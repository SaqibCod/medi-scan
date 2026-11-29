package dev.saq.mediscan.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import dev.saq.mediscan.auth.AuthProperties;
import dev.saq.mediscan.support.TestAuthProperties;
import dev.saq.mediscan.support.TestProperties;

/**
 * The {@code prod} startup guard.
 *
 * <p>A plain unit test, like {@code LlmProviderGuardTest}: the thing under test is a
 * constructor that throws. Everything here is a value whose development default works locally
 * and is wrong in production, which is exactly the class of mistake that otherwise shows up as
 * a deployed site that cannot reach its own API.
 *
 * <p>The last test is the one that matters most. Three of these variables are secrets and a
 * database URL can carry credentials in its query string, so the failure message must name
 * variables and never carry a value.
 */
class ProdStartupGuardTest {

	private static final String NEON_URL = "jdbc:postgresql://ep-example-123.eu-central-1.aws"
			+ ".neon.tech/mediscan?sslmode=require";

	private static final String SITE_ORIGIN = "https://medi-scan.example.com";

	private static final String CLIENT_ID = "app.apps.googleusercontent.com";

	@Test
	@DisplayName("a complete production configuration starts")
	void completeConfigurationStarts() {
		assertThatCode(() -> guard(prodEnvironment(), production(), prodOrigin(), "prod"))
				.doesNotThrowAnyException();
	}

	@Test
	@DisplayName("every other profile is left alone, defaults and all")
	void otherProfilesAreNotChecked() {
		// The local defaults are a localhost database, an http origin and no keys at all.
		// Under `local` that is the intended setup, not a misconfiguration.
		MediScanProperties localOrigin = TestProperties.withAllowedOrigin("http://localhost:3000");

		assertThatCode(() -> guard(localEnvironment(), TestAuthProperties.defaults(), localOrigin,
				"local")).doesNotThrowAnyException();
		assertThatCode(() -> guard(localEnvironment(), TestAuthProperties.defaults(), localOrigin,
				"test")).doesNotThrowAnyException();
		assertThatCode(() -> guard(localEnvironment(), TestAuthProperties.defaults(), localOrigin))
				.doesNotThrowAnyException();
	}

	@Test
	@DisplayName("a database left on localhost refuses to start")
	void localDatabaseFails() {
		assertThatThrownBy(() -> guard(localEnvironment(), production(), prodOrigin(), "prod"))
				.isInstanceOf(IllegalStateException.class)
				.hasMessageContaining("DATABASE_URL")
				.hasMessageContaining("Neon");
	}

	@Test
	@DisplayName("a missing database password refuses to start")
	void missingPasswordFails() {
		MockEnvironment environment = prodEnvironment();
		environment.setProperty("spring.datasource.password", "");

		assertThatThrownBy(() -> guard(environment, production(), prodOrigin(), "prod"))
				.isInstanceOf(IllegalStateException.class)
				.hasMessageContaining("DATABASE_PASSWORD");
	}

	@Test
	@DisplayName("a CORS origin that is not https refuses to start")
	void nonHttpsOriginFails() {
		// A browser blocks an https page calling an http API, so this origin could never have
		// worked - and a wildcard is forbidden outright (contract 1.4).
		MediScanProperties httpOrigin = TestProperties.withAllowedOrigin("http://medi-scan.example.com");

		assertThatThrownBy(() -> guard(prodEnvironment(), production(), httpOrigin, "prod"))
				.isInstanceOf(IllegalStateException.class)
				.hasMessageContaining("ALLOWED_ORIGIN")
				.hasMessageContaining("https://");
	}

	@Test
	@DisplayName("a blank CORS origin refuses to start")
	void blankOriginFails() {
		assertThatThrownBy(() -> guard(prodEnvironment(), production(),
				TestProperties.withAllowedOrigin(""), "prod"))
				.isInstanceOf(IllegalStateException.class)
				.hasMessageContaining("ALLOWED_ORIGIN");
	}

	@Test
	@DisplayName("no Google client id refuses to start")
	void missingGoogleClientIdFails() {
		AuthProperties noClientId = auth("", TestAuthProperties.TWO_KEYS, TestAuthProperties.KID_TWO);

		assertThatThrownBy(() -> guard(prodEnvironment(), noClientId, prodOrigin(), "prod"))
				.isInstanceOf(IllegalStateException.class)
				.hasMessageContaining("GOOGLE_CLIENT_ID");
	}

	@Test
	@DisplayName("no signing keys refuses to start, naming both variables")
	void missingSigningKeysFails() {
		assertThatThrownBy(() -> guard(prodEnvironment(), auth(CLIENT_ID, "", ""), prodOrigin(),
				"prod"))
				.isInstanceOf(IllegalStateException.class)
				.hasMessageContaining("JWT_SIGNING_KEYS")
				.hasMessageContaining("JWT_CURRENT_KID");
	}

	@Test
	@DisplayName("every problem is reported at once, not one restart at a time")
	void reportsEveryProblemTogether() {
		// Fixing a production .env over SSH, one restart per variable, is miserable.
		MockEnvironment environment = localEnvironment();
		environment.setProperty("spring.datasource.password", "");

		assertThatThrownBy(() -> guard(environment, auth("", "", ""),
				TestProperties.withAllowedOrigin(""), "prod"))
				.isInstanceOf(IllegalStateException.class)
				.hasMessageContaining("DATABASE_URL")
				.hasMessageContaining("DATABASE_PASSWORD")
				.hasMessageContaining("ALLOWED_ORIGIN")
				.hasMessageContaining("GOOGLE_CLIENT_ID")
				.hasMessageContaining("JWT_SIGNING_KEYS");
	}

	@Test
	@DisplayName("no administrator is a warning, not a failure")
	void emptyAdminSubjectsStarts() {
		// The runbook deploys before the owner's Google `sub` is known - you have to sign in
		// once to find it - so an empty list is a legitimate first deployment.
		assertThat(production().adminSubjects()).isEmpty();

		assertThatCode(() -> guard(prodEnvironment(), production(), prodOrigin(), "prod"))
				.doesNotThrowAnyException();
	}

	@Test
	@DisplayName("the failure message carries no value, only variable names")
	void messageNeverCarriesAValue() {
		String password = "neon-production-password-NOT-REAL";
		String keys = "k2026a:c2VjcmV0LXNpZ25pbmcta2V5LXZhbHVlLW5vdC1yZWFs";
		String origin = "http://leaked-origin.example.com";

		MockEnvironment environment = prodEnvironment();
		environment.setProperty("spring.datasource.url",
				"jdbc:postgresql://localhost:5433/x?password=" + password);
		environment.setProperty("spring.datasource.password", password);

		assertThatThrownBy(() -> guard(environment, auth("", keys, "k2026a"),
				TestProperties.withAllowedOrigin(origin), "prod"))
				.isInstanceOf(IllegalStateException.class)
				.satisfies(failure -> assertThat(failure.getMessage())
						.contains("DATABASE_URL", "ALLOWED_ORIGIN", "GOOGLE_CLIENT_ID")
						.doesNotContain(password)
						.doesNotContain(keys)
						.doesNotContain(origin));
	}

	/** A production-shaped auth configuration: a client id, real keys, no admins yet. */
	private static AuthProperties production() {
		return auth(CLIENT_ID, TestAuthProperties.TWO_KEYS, TestAuthProperties.KID_TWO);
	}

	private static AuthProperties auth(String clientId, String signingKeys, String currentKid) {
		AuthProperties base = TestAuthProperties.defaults();
		AuthProperties.Jwt jwt = base.jwt();
		return new AuthProperties(
				new AuthProperties.Google(clientId, base.google().jwkSetUri()),
				new AuthProperties.Jwt(signingKeys, currentKid, jwt.issuer(), jwt.audience(),
						jwt.accessTtl(), jwt.clockSkew()),
				base.refresh(), base.adminSubjects());
	}

	private static MediScanProperties prodOrigin() {
		return TestProperties.withAllowedOrigin(SITE_ORIGIN);
	}

	private static MockEnvironment prodEnvironment() {
		MockEnvironment environment = new MockEnvironment();
		environment.setProperty("spring.datasource.url", NEON_URL);
		environment.setProperty("spring.datasource.username", "mediscan_owner");
		environment.setProperty("spring.datasource.password", "a-password");
		return environment;
	}

	/** The defaults from {@code application.yml}: a database on localhost. */
	private static MockEnvironment localEnvironment() {
		MockEnvironment environment = new MockEnvironment();
		environment.setProperty("spring.datasource.url",
				"jdbc:postgresql://localhost:5433/mediscan");
		environment.setProperty("spring.datasource.username", "postgres");
		environment.setProperty("spring.datasource.password", "postgres");
		return environment;
	}

	private static ProdStartupGuard guard(MockEnvironment environment, AuthProperties auth,
			MediScanProperties properties, String... profiles) {
		environment.setActiveProfiles(profiles);
		return new ProdStartupGuard(properties, auth, environment);
	}
}
