package dev.saq.mediscan.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.zaxxer.hikari.HikariDataSource;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.core.env.EnumerablePropertySource;
import org.springframework.core.env.PropertySource;
import org.springframework.core.io.ClassPathResource;

/**
 * What the {@code prod} profile promises, asserted against {@code application.yml} itself.
 *
 * <p>Every value here exists to let Neon's compute fall asleep. The free plan allows 100
 * compute-hours a month and suspends after five idle minutes, so a pool that holds
 * connections, a keepalive on a timer, or a sweep every fifteen minutes is the difference
 * between about 15 compute-hours a month and more than the plan allows (docs/plan.md 11, P4).
 * None of that is visible until the month runs out, which is why it is tested here.
 *
 * <p>The values are read from the file rather than repeated, and the pool settings are then
 * <em>bound to a real {@link HikariDataSource}</em>. That second step is the one with teeth:
 * {@code spring.datasource.hikari.*} ignores keys it does not recognise, so a misspelled
 * property name would silently leave the default in place and no assertion about the file's
 * contents would notice.
 */
class ProdProfileTest {

	/** Hikari's own default, which is what a misspelled property name would leave behind. */
	private static final int HIKARI_DEFAULT_POOL_SIZE = 10;

	/** HikariCP 7.0.2's default: a ping on every idle connection, every two minutes. */
	private static final long HIKARI_DEFAULT_KEEPALIVE_MS = 120_000L;

	private static final ApplicationContextRunner RUNNER = new ApplicationContextRunner()
			.withConfiguration(AutoConfigurations.of(DataSourceAutoConfiguration.class));

	@Test
	@DisplayName("the pool empties when idle, so Neon can suspend")
	void poolEmptiesWhenIdle() throws IOException {
		withProdDataSource(dataSource -> {
			// 0, not Hikari's default of 10: ten connections held open forever is ten
			// reasons the compute never suspends.
			assertThat(dataSource.getMinimumIdle()).isZero();

			// And HikariCP's documented precondition for idle-timeout meaning anything at
			// all: "only applies when minimumIdle is defined to be less than
			// maximumPoolSize". Default minimumIdle *is* maximumPoolSize, so without the
			// line above, the one below would be dead configuration.
			assertThat(dataSource.getMinimumIdle()).isLessThan(dataSource.getMaximumPoolSize());

			// Under Neon's five-minute window, so the pool has let go before the compute
			// decides to suspend.
			assertThat(dataSource.getIdleTimeout())
					.isLessThan(Duration.ofMinutes(5).toMillis())
					.isPositive();
		});
	}

	@Test
	@DisplayName("no keepalive, because a keepalive is a query on a timer")
	void keepaliveStaysDisabled() throws IOException {
		// This assertion failed the first time it was run, which is the reason it exists.
		// HikariCP's default keepaliveTime is 120000, not 0: every idle connection is
		// "pinged" with isValid() every two minutes. That is a query on a timer, and it
		// resets Neon's five-minute idle clock forever - the database would never suspend.
		withProdDataSource(dataSource -> {
			assertThat(dataSource.getKeepaliveTime())
					.as("keepalive must be explicitly disabled; HikariCP's default is %d",
							HIKARI_DEFAULT_KEEPALIVE_MS)
					.isNotEqualTo(HIKARI_DEFAULT_KEEPALIVE_MS)
					.isZero();
		});
	}

	@Test
	@DisplayName("the pool settings bind, so none of the property names is misspelled")
	void poolSettingsBind() throws IOException {
		withProdDataSource(dataSource -> {
			assertThat(dataSource.getMaximumPoolSize())
					.as("maximum-pool-size did not bind; Hikari's default survived")
					.isNotEqualTo(HIKARI_DEFAULT_POOL_SIZE)
					.isEqualTo(5);

			// Long enough for the first query after a suspend to wait out the cold start.
			assertThat(dataSource.getConnectionTimeout())
					.isGreaterThanOrEqualTo(Duration.ofSeconds(10).toMillis());

			assertThat(dataSource.getMaxLifetime()).isPositive();
		});
	}

	@Test
	@DisplayName("retention runs hourly, not every fifteen minutes")
	void retentionIsHourly() throws IOException {
		// 24 wakes a day costs about 15 compute-hours a month; the base profile's 15 minutes
		// would cost about 60 before a single visitor arrived.
		assertThat(prodDocument()).containsEntry("mediscan.retention.interval-ms", "3600000");

		assertThat(baseDocument())
				.as("the base default should still be the 15 minutes of dataflow 9.2, "
						+ "so the prod override is a real override")
				.containsEntry("mediscan.retention.interval-ms", "900000");
	}

	@Test
	@DisplayName("liveness and readiness probes are switched on explicitly")
	void probesAreEnabled() throws IOException {
		// True is also Boot 4.1's default. Setting it anyway is deliberate: it is what
		// provides /actuator/health/liveness, and the container's healthcheck calls that
		// path 2,880 times a day. A default that moved would take the healthcheck with it -
		// and a healthcheck falling back to /actuator/health is a database query every 30
		// seconds, which is the one thing P4 forbids.
		assertThat(prodDocument())
				.containsEntry("management.endpoint.health.probes.enabled", "true");
	}

	@Test
	@DisplayName("the prod profile sets no secret and no connection string")
	void prodProfileHoldsNoSecrets() throws IOException {
		// Everything that identifies or authenticates comes from the server's .env through
		// the base profile's placeholders. A value appearing here would be a value in git.
		assertThat(prodDocument().keySet())
				.noneMatch(key -> key.startsWith("spring.datasource.url"))
				.noneMatch(key -> key.contains("password"))
				.noneMatch(key -> key.contains("username"))
				.noneMatch(key -> key.contains("api-key"))
				.noneMatch(key -> key.contains("signing-keys"));
	}

	/**
	 * Binds the prod profile's {@code spring.datasource.hikari.*} keys onto a real pool.
	 *
	 * <p>Hikari does not connect when it is constructed, so this needs no database. A URL and
	 * driver are supplied only because {@code DataSourceAutoConfiguration} needs them to
	 * choose a pooled data source at all.
	 */
	private static void withProdDataSource(ThrowingConsumer<HikariDataSource> assertions)
			throws IOException {

		List<String> properties = new ArrayList<>(List.of(
				"spring.datasource.url=jdbc:postgresql://a-host-that-is-never-contacted/mediscan",
				"spring.datasource.driver-class-name=org.postgresql.Driver"));

		prodDocument().forEach((key, value) -> {
			// `spring.config.activate.on-profile` selects the document and would confuse the
			// runner, which has no profiles of its own.
			if (key.startsWith("spring.datasource.hikari.")) {
				properties.add(key + "=" + value);
			}
		});

		RUNNER.withPropertyValues(properties.toArray(String[]::new)).run(context -> {
			assertThat(context).hasSingleBean(HikariDataSource.class);
			assertions.accept(context.getBean(HikariDataSource.class));
		});
	}

	/** The document activated by the {@code prod} profile. */
	private static Map<String, String> prodDocument() throws IOException {
		return documentFor("prod");
	}

	/** The first document, which applies to every profile. */
	private static Map<String, String> baseDocument() throws IOException {
		return documentFor(null);
	}

	/**
	 * Reads one document out of {@code application.yml}.
	 *
	 * <p>Found by its {@code spring.config.activate.on-profile} marker rather than by
	 * position, so adding a profile document above this one does not quietly make the test
	 * assert about the wrong half of the file.
	 */
	private static Map<String, String> documentFor(String profile) throws IOException {
		List<PropertySource<?>> documents = new YamlPropertySourceLoader()
				.load("application.yml", new ClassPathResource("application.yml"));

		for (PropertySource<?> document : documents) {
			Map<String, String> values = flatten(document);
			String activeFor = values.get("spring.config.activate.on-profile");

			if (profile == null ? activeFor == null : profile.equals(activeFor)) {
				return values;
			}
		}
		throw new AssertionError("application.yml has no document for profile " + profile);
	}

	private static Map<String, String> flatten(PropertySource<?> source) {
		Map<String, String> values = new LinkedHashMap<>();
		if (source instanceof EnumerablePropertySource<?> enumerable) {
			for (String name : enumerable.getPropertyNames()) {
				Object value = enumerable.getProperty(name);
				values.put(name, value == null ? null : String.valueOf(value));
			}
		}
		return values;
	}

	/** So the assertion lambdas can sit inside a method that declares {@code IOException}. */
	private interface ThrowingConsumer<T> {
		void accept(T value) throws Exception;
	}
}
