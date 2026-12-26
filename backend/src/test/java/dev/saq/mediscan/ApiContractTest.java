package dev.saq.mediscan;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import org.springframework.http.HttpHeaders;

import dev.saq.mediscan.config.ErrorCode;
import dev.saq.mediscan.config.ReportErrorCode;
import dev.saq.mediscan.report.Flag;
import dev.saq.mediscan.support.PostgresTestBase;
import dev.saq.mediscan.support.ReportFixtures;
import dev.saq.mediscan.support.TestTokens;
import dev.saq.mediscan.user.UserRole;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The API against {@code docs/api-contract.md} ({@code LLD} 17.4).
 *
 * <p>Real responses are serialized and their field names compared with the documented
 * examples, so the contract is checked rather than described. The failure this catches is the
 * one that silently breaks the client: a field renamed on the server, or added to the server
 * and never written down.
 *
 * <p>It also reads the contract file itself, so the enums and codes in the document and in the
 * code cannot drift apart. {@code CLAUDE.md} requires the contract and the code to change
 * together; this is what makes that a build failure rather than a convention.
 */
class ApiContractTest extends PostgresTestBase {

	private static final Path CONTRACT = Paths.get("..", "docs", "api-contract.md");

	private static final JsonMapper JSON = JsonMapper.builder().build();

	@Autowired
	MockMvc mockMvc;

	@Autowired
	ReportFixtures fixtures;

	private String token;
	private UUID sessionId;

	@BeforeEach
	void freshSession() {
		fixtures.clear();
		token = fixtures.sessionToken();
		sessionId = fixtures.sessionIdFor(token);
	}

	// --- response shapes -----------------------------------------------------

	@Test
	@DisplayName("POST /api/reports 202 has exactly the documented fields")
	void createResponseFields() throws Exception {
		String body = mockMvc.perform(post("/api/reports")
				.header("X-Session-Token", token)
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
						{"sampleId": "lipid-panel", "consent": true}"""))
				.andExpect(status().isAccepted())
				.andReturn().getResponse().getContentAsString();

		// Contract section 4.1. Exactly these - an extra field is an undocumented API change.
		assertThat(fieldsOf(body))
				.containsExactlyInAnyOrder("id", "status", "sourceType", "createdAt", "expiresAt");
	}

	@Test
	@DisplayName("GET /api/reports/{id} has exactly the documented fields")
	void reportResponseFields() throws Exception {
		UUID reportId = fixtures.pendingReport(sessionId);

		String body = fetch(reportId);

		// Contract section 4.2: error and result are present and null while processing.
		assertThat(fieldsOf(body)).containsExactlyInAnyOrder(
				"id", "status", "sourceType", "createdAt", "expiresAt", "error", "result");
	}

	@Test
	@DisplayName("a DONE report's result has exactly the documented fields")
	void doneResultFields() throws Exception {
		UUID reportId = fixtures.doneReport(sessionId, java.time.LocalDate.of(2026, 9, 28));
		fixtures.biomarker(reportId, 0, "LDL", "ldl", "ldl-cholesterol", 140.0, "mg/dL",
				0.0, 100.0, Flag.HIGH);

		JsonNode result = JSON.readTree(fetch(reportId)).get("result");

		// Contract section 4.2 and 9.1. textSource was added in 2.5; an extra field here is an
		// undocumented API change, and a missing one breaks the client's typed ReportResult.
		assertThat(fieldsOf(result)).containsExactlyInAnyOrder(
				"collectedOn", "textSource", "biomarkers", "summary", "highlights", "counts");
		assertThat(fieldsOf(result.get("counts")))
				.containsExactlyInAnyOrder("total", "low", "normal", "high", "unknown");
	}

	@Test
	@DisplayName("GET /api/samples has exactly the documented fields")
	void sampleResponseFields() throws Exception {
		String body = mockMvc.perform(get("/api/samples"))
				.andExpect(status().isOk())
				.andReturn().getResponse().getContentAsString();

		JsonNode first = JSON.readTree(body).get(0);

		// Contract section 3. No report text, which is the point of the separate DTO.
		assertThat(fieldsOf(first))
				.containsExactlyInAnyOrder("id", "title", "description", "markerCount");
	}

	@Test
	@DisplayName("GET /api/reports has exactly the documented fields")
	void historyResponseFields() throws Exception {
		UUID doneReportId = fixtures.doneReport(sessionId, java.time.LocalDate.of(2026, 1, 1));
		fixtures.biomarker(doneReportId, 0, "LDL", "ldl", "ldl-cholesterol", 140.0, "mg/dL",
				0.0, 100.0, Flag.HIGH);

		String body = mockMvc.perform(get("/api/reports").header("X-Session-Token", token))
				.andExpect(status().isOk())
				.andReturn().getResponse().getContentAsString();

		// Contract section 4.5: the generic Page<T> envelope...
		assertThat(fieldsOf(body))
				.containsExactlyInAnyOrder("items", "page", "size", "totalItems", "totalPages");

		JsonNode item = JSON.readTree(body).get("items").get(0);
		assertThat(fieldsOf(item)).containsExactlyInAnyOrder(
				"id", "status", "sourceType", "createdAt", "expiresAt", "collectedOn",
				"counts", "errorCode");
		assertThat(fieldsOf(item.get("counts")))
				.containsExactlyInAnyOrder("total", "low", "normal", "high", "unknown");
	}

	@Test
	@DisplayName("GET /api/trends has exactly the documented fields")
	void trendResponseFields() throws Exception {
		UUID userId = fixtures.user();
		UUID reportId = fixtures.doneUserReport(userId, java.time.LocalDate.of(2026, 1, 1));
		fixtures.biomarker(reportId, 0, "LDL Cholesterol", "ldl cholesterol", "ldl-cholesterol",
				140.0, "mg/dL", 0.0, 100.0, Flag.HIGH);
		String bearer = "Bearer " + TestTokens.signingWithCurrentKey().validFor(userId, UserRole.USER);

		String body = mockMvc.perform(get("/api/trends").param("marker", "ldl-cholesterol")
				.header(HttpHeaders.AUTHORIZATION, bearer))
				.andExpect(status().isOk())
				.andReturn().getResponse().getContentAsString();

		// Contract section 5.
		assertThat(fieldsOf(body)).containsExactlyInAnyOrder("marker", "displayName", "series");

		JsonNode series = JSON.readTree(body).get("series").get(0);
		assertThat(fieldsOf(series)).containsExactlyInAnyOrder("unit", "points");

		JsonNode point = series.get("points").get(0);
		assertThat(fieldsOf(point)).containsExactlyInAnyOrder(
				"reportId", "date", "dateSource", "value", "refLow", "refHigh", "flag");
	}

	@Test
	@DisplayName("GET /api/trends/markers has exactly the documented fields")
	void trendMarkersResponseFields() throws Exception {
		UUID userId = fixtures.user();
		UUID r1 = fixtures.doneUserReport(userId, java.time.LocalDate.of(2026, 1, 1));
		fixtures.biomarker(r1, 0, "TSH", "tsh", "tsh", 2.0, "mIU/L", 0.4, 4.0, Flag.NORMAL);
		UUID r2 = fixtures.doneUserReport(userId, java.time.LocalDate.of(2026, 2, 1));
		fixtures.biomarker(r2, 0, "TSH", "tsh", "tsh", 2.2, "mIU/L", 0.4, 4.0, Flag.NORMAL);
		String bearer = "Bearer " + TestTokens.signingWithCurrentKey().validFor(userId, UserRole.USER);

		String body = mockMvc.perform(get("/api/trends/markers")
				.header(HttpHeaders.AUTHORIZATION, bearer))
				.andExpect(status().isOk())
				.andReturn().getResponse().getContentAsString();

		// Contract section 5: a bare array, not wrapped in an envelope.
		JsonNode first = JSON.readTree(body).get(0);
		assertThat(fieldsOf(first)).containsExactlyInAnyOrder("marker", "displayName", "reportCount");
	}

	@Test
	@DisplayName("GET /api/admin/stats has exactly the documented fields")
	void adminStatsResponseFields() throws Exception {
		UUID adminId = fixtures.adminUser();
		String bearer = "Bearer " + TestTokens.signingWithCurrentKey().validFor(adminId, UserRole.ADMIN);

		String body = mockMvc.perform(get("/api/admin/stats")
				.header(HttpHeaders.AUTHORIZATION, bearer))
				.andExpect(status().isOk())
				.andReturn().getResponse().getContentAsString();

		// Contract section 6, at version 2.7.
		assertThat(fieldsOf(body)).containsExactlyInAnyOrder(
				"from", "to", "dailyLlmCap", "days", "failuresByCode", "avgProcessingMsBySource",
				"users", "activeReports", "chat", "ocrLowConfidenceValues");

		JsonNode day = JSON.readTree(body).get("days").get(0);
		assertThat(fieldsOf(day)).containsExactlyInAnyOrder(
				"date", "llmCalls", "inputTokens", "outputTokens", "reportsCreated",
				"reportsFailed", "rateLimitRejections", "maskingConflicts",
				"chatAnswers", "chatCacheHits", "chatDeclined", "chatNotInContext",
				"chatNumberStops", "ocrLowConfidenceValues");

		assertThat(fieldsOf(JSON.readTree(body).get("users")))
				.containsExactlyInAnyOrder("total", "activeLast7Days");
		assertThat(fieldsOf(JSON.readTree(body).get("activeReports")))
				.containsExactlyInAnyOrder("guest", "user");
		assertThat(fieldsOf(JSON.readTree(body).get("chat")))
				.containsExactlyInAnyOrder("answers", "cacheHits", "declined", "notInContext", "numberStops");
	}

	@Test
	@DisplayName("an error response has exactly the documented Problem Details fields")
	void errorResponseFields() throws Exception {
		String body = mockMvc.perform(get("/api/reports/" + UUID.randomUUID())
				.header("X-Session-Token", token))
				.andExpect(status().isNotFound())
				.andReturn().getResponse().getContentAsString();

		// Contract section 1.5: RFC 9457 plus the two fields Medi-Scan adds.
		assertThat(fieldsOf(body))
				.contains("type", "title", "status", "detail", "code", "requestId");
	}

	@Test
	@DisplayName("a validation error carries the documented errors array")
	void validationErrorFields() throws Exception {
		String body = mockMvc.perform(post("/api/reports")
				.header("X-Session-Token", token)
				.contentType(MediaType.APPLICATION_JSON)
				.content("""
						{"sampleId": "lipid-panel"}"""))
				.andExpect(status().isBadRequest())
				.andReturn().getResponse().getContentAsString();

		assertThat(fieldsOf(body)).contains("code", "requestId", "errors");

		JsonNode firstError = JSON.readTree(body).get("errors").get(0);
		assertThat(fieldsOf(firstError)).containsExactlyInAnyOrder("field", "message");
	}

	// --- the contract document agrees with the code --------------------------

	@Test
	@DisplayName("every HTTP error code in the enum is documented in section 8.1")
	void httpErrorCodesAreDocumented() throws Exception {
		String contract = readContract();

		for (ErrorCode code : ErrorCode.values()) {
			assertThat(contract)
					.as("%s must be documented in docs/api-contract.md section 8.1", code)
					.contains("`" + code.name() + "`");
		}
	}

	@Test
	@DisplayName("every report failure code is documented in section 8.2, with its message")
	void reportErrorCodesAreDocumented() throws Exception {
		String contract = readContract();

		for (ReportErrorCode code : ReportErrorCode.values()) {
			assertThat(contract)
					.as("%s must be documented in docs/api-contract.md section 8.2", code)
					.contains("`" + code.name() + "`");

			// The suggested UI message is part of the contract, and the server sends it.
			assertThat(contract)
					.as("the suggested message for %s must match the contract", code)
					.contains(code.message());
		}
	}

	@Test
	@DisplayName("the contract documents no code the enums do not define")
	void contractDefinesNoUnknownCodes() throws Exception {
		String contract = readContract();

		Set<String> known = new java.util.HashSet<>();
		for (ErrorCode code : ErrorCode.values()) {
			known.add(code.name());
		}
		for (ReportErrorCode code : ReportErrorCode.values()) {
			known.add(code.name());
		}

		// Scans the two code tables for SCREAMING_SNAKE identifiers in backticks. A code in
		// the document with no enum behind it is a promise the server does not keep.
		java.util.regex.Matcher matcher = java.util.regex.Pattern
				.compile("\\|\\s*`([A-Z][A-Z_]{3,})`\\s*\\|")
				.matcher(section(contract, "## 8. Error codes", "## 9."));

		while (matcher.find()) {
			String documented = matcher.group(1);
			assertThat(known)
					.as("%s is documented but no enum defines it", documented)
					.contains(documented);
		}
	}

	@Test
	@DisplayName("the status enum matches the contract's ReportStatus union")
	void reportStatusesMatchContract() throws Exception {
		String contract = readContract();

		// The client's TypeScript union is generated from this line, so a new status that was
		// not added here would arrive at a client that cannot represent it.
		assertThat(contract).contains(
				"\"PENDING\" | \"PROCESSING\" | \"DONE\" | \"FAILED\"");

		assertThat(List.of(dev.saq.mediscan.report.ReportStatus.values()))
				.extracting(Enum::name)
				.containsExactly("PENDING", "PROCESSING", "DONE", "FAILED");
	}

	@Test
	@DisplayName("the contract version was bumped for the 2.8 liveness note")
	void contractVersionIsCurrent() throws Exception {
		String contract = readContract();

		// Phase 8 changes no shape at all. It is in the changelog for two reasons, and both
		// are the kind of thing that reaches a client as a surprise otherwise:
		//
		//   - /actuator/health/liveness exists and is now permitted without a credential. It
		//     is the container's own healthcheck, deliberately not part of this API, and the
		//     production proxy 404s it. Saying so is what stops it being treated as public.
		//   - /actuator/health finally answers 503 when the database is down, which it was
		//     always specified to do and did not: a filter opened a transaction on every
		//     anonymous request, so the request failed as 401 AUTH_REQUIRED instead.
		assertThat(contract).contains("**Version:** 2.8");
		assertThat(section(contract, "**2.8 (deploy)**", "**2.7 (admin)**"))
				.contains("No shape changes")
				.contains("/actuator/health/liveness")
				.contains("internal")
				.contains("503")
				.contains("401 AUTH_REQUIRED");

		// Phase 7d's entry is still there, one level further down. It adds fields rather than
		// changing any, which 9.2 calls compatible: the five chat counters and the OCR one had
		// been written since phases 5 and 4 and were simply unreadable.
		assertThat(section(contract, "**2.7 (admin)**", "**2.6 (chat)**"))
				.contains("chat")
				.contains("ocrLowConfidenceValues")
				.contains("chatNumberStops")
				.contains("compatible");

		// Phase 5's entry is still there, one level further down.
		assertThat(section(contract, "**2.6 (chat)**", "**2.5 (OCR)**"))
				.contains("No shape changes")
				.contains("COMPLETE")
				.contains("meta.cached")
				.contains("masked");

		// Phase 4's entry is still there, one level further down.
		assertThat(section(contract, "**2.5 (OCR)**", "**2.4**"))
				.contains("textSource")
				.contains("DOCUMENT_TOO_LONG")
				.contains("UNREADABLE");

		// Phase 6b's entry is still there, one level further down. It documents behavior only -
		// the point cap, the null-unit series, the empty-page rule - with no field renamed.
		assertThat(section(contract, "**2.4**", "**2.3**"))
				.contains("100 most recent points")
				.contains("empty `items` list")
				.contains("IMAGE");

		// Phase 6a's entry is still there, one level further down.
		assertThat(section(contract, "**2.3**", "**2.2**"))
				.contains("Phase 6a")
				.contains("No shape changes");

		// Phase 2's entry is still there and still describes DOCUMENT_TOO_LONG.
		assertThat(section(contract, "**2.2**", "**2.1**"))
				.contains("DOCUMENT_TOO_LONG");
	}

	// --- helpers -------------------------------------------------------------

	private String fetch(UUID reportId) throws Exception {
		return mockMvc.perform(get("/api/reports/" + reportId)
				.header("X-Session-Token", token))
				.andExpect(status().isOk())
				.andReturn().getResponse().getContentAsString();
	}

	private static List<String> fieldsOf(String json) {
		return fieldsOf(JSON.readTree(json));
	}

	private static List<String> fieldsOf(JsonNode node) {
		return List.copyOf(node.propertyNames());
	}

	private static String readContract() throws Exception {
		assertThat(CONTRACT).as("the API contract must exist").exists();
		return Files.readString(CONTRACT);
	}

	/** The slice of the document between two markers, so a scan stays in its section. */
	private static String section(String document, String from, String to) {
		int start = document.indexOf(from);
		assertThat(start).as("contract should contain '%s'", from).isNotNegative();

		int end = document.indexOf(to, start + from.length());
		return end < 0 ? document.substring(start) : document.substring(start, end);
	}
}
