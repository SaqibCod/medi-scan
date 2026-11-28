import type { AdminStats } from "./api-types";
import { ADMIN_COPY } from "./copy";

/**
 * Turning `AdminStats` into the numbers the dashboard prints (7d LLD 3).
 *
 * <strong>Every date here is UTC, deliberately.</strong> This is the one page in Medi-Scan
 * that does not use the reader's time zone, and it is the opposite choice from every
 * user-facing page on purpose: the counters are keyed by UTC calendar day, so rendering them
 * in local time would file a day's numbers under the wrong heading for anyone west of
 * Greenwich — and "AI calls today" would start reading the wrong row entirely.
 *
 * It is all pure functions over the response so the arithmetic can be tested without a DOM
 * (LLD 8), and so there is exactly one definition of "finished" and of the cap percentage.
 */

/** The range tabs, and what `?days=` may be. */
export const RANGES = ADMIN_COPY.ranges;
export const DEFAULT_RANGE = 14;

/** `?days=` is a URL anyone can type: an unknown value falls back rather than fails. */
export function parseRange(value: string | null): number {
  const days = Number(value);
  return (RANGES as readonly number[]).includes(days) ? days : DEFAULT_RANGE;
}

const COUNT = new Intl.NumberFormat("en-GB");

/** Thousands separators, as the mockup shows ("1,033"). */
export function count(n: number): string {
  return COUNT.format(n);
}

/** One decimal, as the mockup shows ("6.3%"). Not a percentage of nothing. */
export function percent(part: number, whole: number): string {
  if (whole <= 0) return "0.0";
  return ((part / whole) * 100).toFixed(1);
}

/** Whole percent for the cap bar's "42% used". */
export function wholePercent(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((part / whole) * 100);
}

/** Milliseconds as "6.2 s". */
export function seconds(ms: number): string {
  return (ms / 1000).toFixed(1);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * `2026-10-08` as "8 Oct", read as three numbers rather than parsed as an instant.
 *
 * `new Date("2026-10-08")` is midnight UTC, which in any negative offset is the 7th. The
 * string is a calendar day and never becomes a `Date` here at all.
 */
export function utcDay(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]}`;
}

/** The same, with the year, for the range line: "8 Oct – 21 Oct 2026". */
export function utcRange(from: string, to: string): string {
  const year = to.slice(0, 4);
  return `${utcDay(from)} – ${utcDay(to)} ${year}`;
}

/** "6 h 12 min" until the next UTC midnight. */
export function untilUtcMidnight(now: Date): string {
  const hours = 23 - now.getUTCHours();
  const minutes = 59 - now.getUTCMinutes();
  return `${hours} h ${minutes} min`;
}

/**
 * Today's AI calls against the cap.
 *
 * "Today" is the last entry in `days[]`, which the contract defines as today in UTC. Reading
 * it positionally rather than matching on a date string means the card cannot go blank
 * because the browser's clock disagrees with the server's about which day it is.
 */
export function todayCalls(stats: AdminStats): number {
  return stats.days.at(-1)?.llmCalls ?? 0;
}

/** The cap bar turns to the warning colour from 80% (LLD 3). */
export const CAP_WARNING_PERCENT = 80;

export interface RangeTotals {
  created: number;
  failed: number;
  rateLimited: number;
  maskingConflicts: number;
}

export function rangeTotals(stats: AdminStats): RangeTotals {
  return stats.days.reduce<RangeTotals>(
    (totals, day) => ({
      created: totals.created + day.reportsCreated,
      failed: totals.failed + day.reportsFailed,
      rateLimited: totals.rateLimited + day.rateLimitRejections,
      maskingConflicts: totals.maskingConflicts + day.maskingConflicts,
    }),
    { created: 0, failed: 0, rateLimited: 0, maskingConflicts: 0 },
  );
}

export interface CallsPoint {
  date: string;
  label: string;
  llmCalls: number;
}

export function callsPerDay(stats: AdminStats): CallsPoint[] {
  return stats.days.map((day) => ({
    date: day.date,
    label: utcDay(day.date),
    llmCalls: day.llmCalls,
  }));
}

export interface ReportsPoint {
  date: string;
  label: string;
  finished: number;
  failed: number;
}

/**
 * The stacked bars.
 *
 * `finished = created − failed`, clamped at zero. The clamp is not defensive noise: the two
 * counters are incremented at different moments — created at upload, failed when the job
 * gives up — so a report created just before midnight and failed just after makes one day
 * briefly show more failures than creations. A negative bar would render as a glitch.
 */
export function reportsPerDay(stats: AdminStats): ReportsPoint[] {
  return stats.days.map((day) => ({
    date: day.date,
    label: utcDay(day.date),
    finished: Math.max(0, day.reportsCreated - day.reportsFailed),
    failed: day.reportsFailed,
  }));
}

export interface FailureRow {
  code: string;
  reason: string;
  count: number;
}

/** Codes sorted by count, highest first; ties keep a stable alphabetical order. */
export function failureRows(stats: AdminStats): FailureRow[] {
  return Object.entries(stats.failuresByCode)
    .filter(([, n]) => n > 0)
    .map(([code, n]) => ({ code, reason: ADMIN_COPY.failureReason[code] ?? code, count: n }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}

export interface ProcessingRow {
  source: string;
  label: string;
  ms: number;
}

/** Slowest first, so the one worth looking at is at the top. */
export function processingRows(stats: AdminStats): ProcessingRow[] {
  return Object.entries(stats.avgProcessingMsBySource)
    .filter((entry): entry is [string, number] => typeof entry[1] === "number")
    .map(([source, ms]) => ({
      source,
      label: ADMIN_COPY.processing.sourceLabel[source] ?? source,
      ms,
    }))
    .sort((a, b) => b.ms - a.ms);
}

/**
 * Whether any photo was processed in the range.
 *
 * When none was, the mockup shows a note rather than a zero. A zero would say "photos take
 * no time"; the note says there is nothing to report, which is the true statement.
 */
export function hasPhotoData(stats: AdminStats): boolean {
  return typeof stats.avgProcessingMsBySource.IMAGE === "number";
}

/** Newest first, which is the order the table disclosure shows (LLD 3). */
export function tableRows(stats: AdminStats): AdminStats["days"] {
  return [...stats.days].reverse();
}
