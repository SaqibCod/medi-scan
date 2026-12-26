package dev.saq.mediscan.stats;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.LocalDate;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.test.web.servlet.MockMvc;

import dev.saq.mediscan.session.GuestAuthFilter;
import dev.saq.mediscan.support.PostgresTestBase;
import dev.saq.mediscan.support.ReportFixtures;
import dev.saq.mediscan.support.StatsFixtures;
import dev.saq.mediscan.support.TestTokens;
import dev.saq.mediscan.user.UserRole;

/**
 * {@code GET /api/admin/stats} (contract section 6, LLD 7, LLD 9 items 25-30).
 *
 * <p>Clears every table the response reads before each test: {@code users.total} and
 * {@code activeReports} are unavoidably global counts, so an exact-value assertion needs a
 * clean slate, the same pattern several other test classes already use.
 */
class AdminStatsControllerTest extends PostgresTestBase {

	private static final String PATH = "/api/admin/stats";

	@Autowired
	private MockMvc mockMvc;

	@Autowired
	private ReportFixtures fixtures;

	@Autowired
	private StatsFixtures stats;

	@BeforeEach
	void cleanSlate() {
		stats.clear();
		fixtures.clear();
	}

	@Test
	@DisplayName("a guest is AUTH_REQUIRED, a USER is FORBIDDEN, an ADMIN gets 200")
	void authorizationMatrix() throws Exception {
		mockMvc.perform(get(PATH))
				.andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.code").value("AUTH_REQUIRED"));

		String guestToken = fixtures.sessionToken();
		mockMvc.perform(get(PATH).header(GuestAuthFilter.HEADER, guestToken))
				.andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.code").value("AUTH_REQUIRED"));

		UUID regularUser = fixtures.user();
		String bearer = "Bearer " + TestTokens.signingWithCurrentKey().validFor(regularUser, UserRole.USER);
		mockMvc.perform(get(PATH).header(HttpHeaders.AUTHORIZATION, bearer))
				.andExpect(status().isForbidden())
				.andExpect(jsonPath("$.code").value("FORBIDDEN"));

		UUID adminId = fixtures.adminUser();
		String adminBearer = "Bearer " + TestTokens.signingWithCurrentKey().validFor(adminId, UserRole.ADMIN);
		mockMvc.perform(get(PATH).header(HttpHeaders.AUTHORIZATION, adminBearer))
				.andExpect(status().isOk());
	}

	@Test
	@DisplayName("exactly `days` entries, oldest first; gap days are zero-filled")
	void gapDaysAreZeroFilled() throws Exception {
		UUID adminId = fixtures.adminUser();
		String auth = adminBearer(adminId);

		LocalDate today = LocalDate.now();
		stats.llmUsage(today, 5);
		stats.dailyStats(today, 100, 50, 2, 1, 0, 0);
		// today - 1 has no rows at all.
		stats.llmUsage(today.minusDays(2), 3);

		mockMvc.perform(get(PATH).param("days", "3").header(HttpHeaders.AUTHORIZATION, auth))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.days.length()").value(3))
				.andExpect(jsonPath("$.days[0].date").value(today.minusDays(2).toString()))
				.andExpect(jsonPath("$.days[0].llmCalls").value(3))
				.andExpect(jsonPath("$.days[1].date").value(today.minusDays(1).toString()))
				.andExpect(jsonPath("$.days[1].llmCalls").value(0))
				.andExpect(jsonPath("$.days[1].reportsCreated").value(0))
				.andExpect(jsonPath("$.days[2].date").value(today.toString()))
				.andExpect(jsonPath("$.days[2].llmCalls").value(5))
				.andExpect(jsonPath("$.days[2].reportsCreated").value(2))
				// The 2.7 fields zero-fill like every other per-day field: a quiet day reports
				// zeros, never a missing field a client would have to guard against.
				.andExpect(jsonPath("$.days[1].chatAnswers").value(0))
				.andExpect(jsonPath("$.days[1].chatCacheHits").value(0))
				.andExpect(jsonPath("$.days[1].chatDeclined").value(0))
				.andExpect(jsonPath("$.days[1].chatNotInContext").value(0))
				.andExpect(jsonPath("$.days[1].chatNumberStops").value(0))
				.andExpect(jsonPath("$.days[1].ocrLowConfidenceValues").value(0))
				// A day with a daily_stats row but no chat activity is zero too, not absent.
				.andExpect(jsonPath("$.days[2].chatAnswers").value(0))
				.andExpect(jsonPath("$.days[2].ocrLowConfidenceValues").value(0));
	}

	@Test
	@DisplayName("chat and OCR totals are the sum of their columns over the range, and days outside it are excluded")
	void chatAndOcrTotals() throws Exception {
		UUID adminId = fixtures.adminUser();
		String auth = adminBearer(adminId);

		LocalDate today = LocalDate.now();
		stats.chatAndOcrStats(today, 10, 3, 2, 1, 1, 4);
		stats.chatAndOcrStats(today.minusDays(1), 5, 1, 0, 2, 0, 7);
		// Inside the range, with no chat activity: contributes zeros, not a gap.
		stats.dailyStats(today.minusDays(2), 100, 50, 2, 1, 0, 0);
		// Outside a 3-day range, and must not reach any total.
		stats.chatAndOcrStats(today.minusDays(9), 99, 99, 99, 99, 99, 99);

		mockMvc.perform(get(PATH).param("days", "3").header(HttpHeaders.AUTHORIZATION, auth))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.chat.answers").value(15))
				.andExpect(jsonPath("$.chat.cacheHits").value(4))
				.andExpect(jsonPath("$.chat.declined").value(2))
				.andExpect(jsonPath("$.chat.notInContext").value(3))
				.andExpect(jsonPath("$.chat.numberStops").value(1))
				.andExpect(jsonPath("$.ocrLowConfidenceValues").value(11))
				// Each total is the sum of the column the table below it shows (LLD 2).
				.andExpect(jsonPath("$.days[0].chatAnswers").value(0))
				.andExpect(jsonPath("$.days[1].chatAnswers").value(5))
				.andExpect(jsonPath("$.days[1].ocrLowConfidenceValues").value(7))
				.andExpect(jsonPath("$.days[2].chatAnswers").value(10))
				.andExpect(jsonPath("$.days[2].chatNumberStops").value(1))
				.andExpect(jsonPath("$.days[2].ocrLowConfidenceValues").value(4));
	}

	@Test
	@DisplayName("a range with no chat or OCR activity reports zeros, not absent fields")
	void chatAndOcrTotalsAreZeroWhenNothingHappened() throws Exception {
		UUID adminId = fixtures.adminUser();

		mockMvc.perform(get(PATH).param("days", "7").header(HttpHeaders.AUTHORIZATION, adminBearer(adminId)))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.chat.answers").value(0))
				.andExpect(jsonPath("$.chat.cacheHits").value(0))
				.andExpect(jsonPath("$.chat.declined").value(0))
				.andExpect(jsonPath("$.chat.notInContext").value(0))
				.andExpect(jsonPath("$.chat.numberStops").value(0))
				.andExpect(jsonPath("$.ocrLowConfidenceValues").value(0));
	}

	@Test
	@DisplayName("failuresByCode and avgProcessingMsBySource sum and average across days; a source with no rows is absent, no IMAGE key")
	void failuresAndProcessingAverages() throws Exception {
		UUID adminId = fixtures.adminUser();
		String auth = adminBearer(adminId);

		LocalDate today = LocalDate.now();
		stats.failure(today, "UNREADABLE", 2);
		stats.failure(today.minusDays(1), "UNREADABLE", 1);
		stats.failure(today, "NO_RESULTS_FOUND", 1);

		stats.processing(today, "PDF", 6000, 2);
		stats.processing(today.minusDays(1), "PDF", 3000, 1);
		// 9000ms / 3 calls = 3000ms average.

		mockMvc.perform(get(PATH).param("days", "7").header(HttpHeaders.AUTHORIZATION, auth))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.failuresByCode.UNREADABLE").value(3))
				.andExpect(jsonPath("$.failuresByCode.NO_RESULTS_FOUND").value(1))
				.andExpect(jsonPath("$.avgProcessingMsBySource.PDF").value(3000))
				.andExpect(jsonPath("$.avgProcessingMsBySource.IMAGE").doesNotExist())
				.andExpect(jsonPath("$.avgProcessingMsBySource.TEXT").doesNotExist());
	}

	@Test
	@DisplayName("activeReports and users counts are right; an expired report is not counted")
	void activeReportsAndUserCounts() throws Exception {
		UUID adminId = fixtures.adminUser();
		String auth = adminBearer(adminId);

		UUID regularUser = fixtures.user();
		fixtures.pendingUserReport(regularUser);

		String guestToken = fixtures.sessionToken();
		UUID sessionId = fixtures.sessionIdFor(guestToken);
		fixtures.pendingReport(sessionId);
		fixtures.expiredReport(sessionId);

		mockMvc.perform(get(PATH).header(HttpHeaders.AUTHORIZATION, auth))
				.andExpect(status().isOk())
				// adminUser + regularUser = 2 app_user rows.
				.andExpect(jsonPath("$.users.total").value(2))
				.andExpect(jsonPath("$.activeReports.guest").value(1))
				.andExpect(jsonPath("$.activeReports.user").value(1));
	}

	@Test
	@DisplayName("days=0, days=91, and days=abc are 400 VALIDATION_ERROR")
	void invalidDaysParameter() throws Exception {
		UUID adminId = fixtures.adminUser();
		String auth = adminBearer(adminId);

		mockMvc.perform(get(PATH).param("days", "0").header(HttpHeaders.AUTHORIZATION, auth))
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));

		mockMvc.perform(get(PATH).param("days", "91").header(HttpHeaders.AUTHORIZATION, auth))
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));

		mockMvc.perform(get(PATH).param("days", "abc").header(HttpHeaders.AUTHORIZATION, auth))
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));
	}

	/**
	 * Names that would mean the response had started carrying an identity.
	 *
	 * <p>A whole-word rule, not a substring one. The original check rejected any name
	 * containing {@code "id"}, which reads well until a field called
	 * {@code ocrLowConfidenceValues} arrives and fails on the {@code id} inside
	 * <em>confidence</em> - a false alarm that would have been "fixed" by weakening the test.
	 * An identifier field ends in {@code Id}/{@code Ids} or is one of the identity words, and
	 * that is what this matches.
	 */
	private static final java.util.regex.Pattern IDENTIFYING_FIELD = java.util.regex.Pattern.compile(
			"(.*(Id|Ids|Uuid|Token|Email|Name|Subject|Sub)$)|(^(id|ids|sub|subject|email|name|token)$)");

	@Test
	@DisplayName("no field anywhere in the response is named like an id, a name, or a subject")
	void responseHasNoIdentifyingFields() throws Exception {
		UUID adminId = fixtures.adminUser();
		String auth = adminBearer(adminId);

		// Recursive: the 2.7 additions put fields one level deeper (days[], chat), and a
		// top-level-only check would have stopped seeing most of the response.
		assertNoIdentifyingFields(AdminStats.class, "AdminStats");

		mockMvc.perform(get(PATH).header(HttpHeaders.AUTHORIZATION, auth))
				.andExpect(status().isOk());
	}

	private static void assertNoIdentifyingFields(Class<?> type, String path) {
		for (java.lang.reflect.RecordComponent component : type.getRecordComponents()) {
			String name = component.getName();
			org.assertj.core.api.Assertions
					.assertThat(IDENTIFYING_FIELD.matcher(name).matches())
					.as("%s.%s is named like an identity, which this response may never carry", path, name)
					.isFalse();

			for (Class<?> nested : recordsWithin(component)) {
				assertNoIdentifyingFields(nested, path + "." + name);
			}
		}
	}

	/**
	 * The record types a component can carry: itself, or the element type of a {@code List}.
	 *
	 * <p>{@code days} is a {@code List<DayStats>}, so without unwrapping the generic the walk
	 * would stop at {@code List} and never look at the six fields this phase added.
	 */
	private static java.util.List<Class<?>> recordsWithin(java.lang.reflect.RecordComponent component) {
		if (component.getType().isRecord()) {
			return java.util.List.of(component.getType());
		}
		if (component.getGenericType() instanceof java.lang.reflect.ParameterizedType parameterized) {
			java.util.List<Class<?>> found = new java.util.ArrayList<>();
			for (java.lang.reflect.Type argument : parameterized.getActualTypeArguments()) {
				if (argument instanceof Class<?> clazz && clazz.isRecord()) {
					found.add(clazz);
				}
			}
			return found;
		}
		return java.util.List.of();
	}

	private static String adminBearer(UUID adminId) {
		return "Bearer " + TestTokens.signingWithCurrentKey().validFor(adminId, UserRole.ADMIN);
	}
}
