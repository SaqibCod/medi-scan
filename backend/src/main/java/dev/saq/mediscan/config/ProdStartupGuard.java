package dev.saq.mediscan.config;

import java.util.ArrayList;
import java.util.List;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

import dev.saq.mediscan.auth.AuthProperties;

/**
 * Refuses to start the {@code prod} profile on configuration that cannot serve.
 *
 * <p>Every value checked here has a development default that works locally and is wrong in
 * production: a database on {@code localhost}, a CORS origin of {@code http://localhost:3000},
 * blank signing keys, a blank Google client id. None of them fails at startup on its own.
 * They fail later, one request at a time, as a page that cannot reach its API, a sign-in that
 * is silently refused, or - worst - a server that came up pointing at nothing and said nothing
 * about it. A deployment that is wrong should not start.
 *
 * <p>Two deliberate choices about the message:
 *
 * <ul>
 * <li><strong>Every problem at once.</strong> Fixing a production {@code .env} over SSH one
 * restart per variable is miserable, so the guard collects all of them and names them
 * together.</li>
 * <li><strong>Names, never values.</strong> The message carries the environment variable's
 * name and what is wrong with it in words - never the value, not truncated, not its length,
 * not "expected x but got y". Three of these variables are secrets, the database URL can
 * carry credentials in its query string, and a startup failure goes straight to a log
 * (CLAUDE.md rule 14, backend/CLAUDE.md "Privacy in code").</li>
 * </ul>
 *
 * <p>Other profiles are left alone entirely. The companion checks live where their subject
 * does: {@link dev.saq.mediscan.llm.LlmProviderGuard} refuses {@code gemini} with no key and
 * the fake provider outside {@code local}/{@code test}, and {@code OcrStartupCheck} requires a
 * working {@code tesseract} under {@code prod}.
 */
@Component
public class ProdStartupGuard {

	private static final Logger log = LoggerFactory.getLogger(ProdStartupGuard.class);

	/** The profile this guard applies to. Everything else starts unchecked. */
	private static final String PROD = "prod";

	public ProdStartupGuard(MediScanProperties properties, AuthProperties auth,
			Environment environment) {

		if (!environment.matchesProfiles(PROD)) {
			return;
		}

		List<String> problems = new ArrayList<>();

		checkDatabase(environment, problems);
		checkAllowedOrigin(properties, problems);
		checkAuth(auth, problems);

		if (!problems.isEmpty()) {
			throw new IllegalStateException(
					"The prod profile is missing or misconfigured settings, so the application "
							+ "will not start. Fix these in the server's .env file:"
							+ System.lineSeparator()
							+ String.join(System.lineSeparator(), problems));
		}

		warnIfNoAdministrator(auth);

		log.info("prod configuration accepted");
	}

	private static void checkDatabase(Environment environment, List<String> problems) {
		String url = environment.getProperty("spring.datasource.url");
		if (isBlank(url)) {
			problems.add("  - DATABASE_URL is not set. It is the Neon connection string.");
		}
		else if (isLocal(url)) {
			// The default in application.yml, which is right for a developer and means
			// production is about to come up pointing at a database that is not there.
			problems.add("  - DATABASE_URL still points at a local database. Production uses "
					+ "the Neon direct (non-pooled) connection string.");
		}

		if (isBlank(environment.getProperty("spring.datasource.username"))) {
			problems.add("  - DATABASE_USER is not set.");
		}
		if (isBlank(environment.getProperty("spring.datasource.password"))) {
			problems.add("  - DATABASE_PASSWORD is not set.");
		}
	}

	private static void checkAllowedOrigin(MediScanProperties properties, List<String> problems) {
		String origin = properties.allowedOrigin();
		if (isBlank(origin)) {
			problems.add("  - ALLOWED_ORIGIN is not set. It is the single site origin allowed "
					+ "to call this API (api-contract.md 1.4).");
		}
		else if (!origin.startsWith("https://")) {
			// A browser blocks an HTTPS page calling a plain-HTTP API, so an http origin here
			// is either a leftover local default or a site that cannot work anyway.
			problems.add("  - ALLOWED_ORIGIN is not an https:// origin. Production is the "
					+ "deployed site's HTTPS origin, exactly one, with no wildcard.");
		}
	}

	private static void checkAuth(AuthProperties auth, List<String> problems) {
		if (!auth.google().isConfigured()) {
			problems.add("  - GOOGLE_CLIENT_ID is not set, so Google sign-in would be refused "
					+ "for everyone. It must match the frontend's.");
		}
		if (isBlank(auth.jwt().signingKeys())) {
			problems.add("  - JWT_SIGNING_KEYS is not set. Generate production keys; never "
					+ "reuse a development one.");
		}
		if (isBlank(auth.jwt().currentKid())) {
			problems.add("  - JWT_CURRENT_KID is not set. It names which key in "
					+ "JWT_SIGNING_KEYS signs new tokens.");
		}
	}

	/**
	 * A warning, not a failure.
	 *
	 * <p>The runbook deploys before the owner's Google {@code sub} is known - you have to sign
	 * in once to find it - so an empty list is a legitimate state for the first deployment.
	 * It still deserves saying, because the symptom otherwise is a dashboard that answers 403
	 * to its owner with nothing explaining why.
	 */
	private static void warnIfNoAdministrator(AuthProperties auth) {
		if (isBlank(auth.adminSubjects())) {
			log.warn("ADMIN_GOOGLE_SUBS is empty: no account can reach the admin dashboard");
		}
	}

	private static boolean isBlank(String value) {
		return value == null || value.isBlank();
	}

	private static boolean isLocal(String url) {
		String lower = url.toLowerCase();
		return lower.contains("localhost") || lower.contains("127.0.0.1") || lower.contains("[::1]");
	}
}
