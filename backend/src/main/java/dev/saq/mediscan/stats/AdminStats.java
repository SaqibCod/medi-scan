package dev.saq.mediscan.stats;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import dev.saq.mediscan.config.ReportErrorCode;
import dev.saq.mediscan.report.SourceType;

/**
 * {@code GET /api/admin/stats}'s body (contract section 6, LLD 7).
 *
 * <p>Counts and averages only - no report ids, session ids, user ids, or names. That is a code
 * review check as much as a design note: every field below is a number, a date, or a map keyed
 * by an enum (LLD 7, test 30).
 */
public record AdminStats(
		LocalDate from,
		LocalDate to,
		int dailyLlmCap,
		List<DayStats> days,
		Map<ReportErrorCode, Long> failuresByCode,
		Map<SourceType, Long> avgProcessingMsBySource,
		Users users,
		ActiveReports activeReports,
		Chat chat,
		long ocrLowConfidenceValues) {

	/** One UTC day's counters, zero-filled when the day has no row in a table. */
	public record DayStats(
			LocalDate date,
			long llmCalls,
			long inputTokens,
			long outputTokens,
			long reportsCreated,
			long reportsFailed,
			long rateLimitRejections,
			long maskingConflicts,
			long chatAnswers,
			long chatCacheHits,
			long chatDeclined,
			long chatNotInContext,
			long chatNumberStops,
			long ocrLowConfidenceValues) {
	}

	/**
	 * How chat answers finished over the range (contract 2.7).
	 *
	 * <p>Five counts and nothing else. There is no field here for a question, an answer, a
	 * report id or a page slug, and there is no table one could be added from: chat text
	 * reaches no column anywhere (root {@code CLAUDE.md} rules 9 and 19). {@code numberStops}
	 * is the one that is a safety signal rather than a usage figure - it rising means the
	 * model is reaching for numbers that are not on the report.
	 */
	public record Chat(long answers, long cacheHits, long declined, long notInContext, long numberStops) {
	}

	public record Users(long total, long activeLast7Days) {
	}

	public record ActiveReports(long guest, long user) {
	}
}
