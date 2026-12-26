import { afterEach, describe, expect, it } from "vitest";

import type { AdminStats } from "./api-types";
import {
  callsPerDay,
  count,
  failureRows,
  hasPhotoData,
  parseRange,
  percent,
  processingRows,
  rangeTotals,
  reportsPerDay,
  seconds,
  tableRows,
  todayCalls,
  untilUtcMidnight,
  utcDay,
  utcRange,
  wholePercent,
} from "./admin";

/**
 * The admin dashboard's arithmetic (7d LLD 8).
 *
 * Pure functions, so every number the page prints can be checked without a browser — and
 * the UTC rule can be checked under time zones the developer's machine will never be in.
 */

function day(date: string, over: Partial<AdminStats["days"][number]> = {}): AdminStats["days"][number] {
  return {
    date,
    llmCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    reportsCreated: 0,
    reportsFailed: 0,
    rateLimitRejections: 0,
    maskingConflicts: 0,
    chatAnswers: 0,
    chatCacheHits: 0,
    chatDeclined: 0,
    chatNotInContext: 0,
    chatNumberStops: 0,
    ocrLowConfidenceValues: 0,
    ...over,
  };
}

function stats(over: Partial<AdminStats> = {}): AdminStats {
  return {
    from: "2026-10-08",
    to: "2026-10-21",
    dailyLlmCap: 500,
    days: [day("2026-10-20"), day("2026-10-21")],
    failuresByCode: {},
    avgProcessingMsBySource: {},
    users: { total: 0, activeLast7Days: 0 },
    activeReports: { guest: 0, user: 0 },
    chat: { answers: 0, cacheHits: 0, declined: 0, notInContext: 0, numberStops: 0 },
    ocrLowConfidenceValues: 0,
    ...over,
  };
}

describe("formatting", () => {
  it("writes thousands separators, as the mockup shows", () => {
    expect(count(1033)).toBe("1,033");
    expect(count(0)).toBe("0");
  });

  it("writes percentages with one decimal", () => {
    expect(percent(65, 1033)).toBe("6.3");
    expect(percent(1, 3)).toBe("33.3");
  });

  it("never divides by zero", () => {
    expect(percent(0, 0)).toBe("0.0");
    expect(wholePercent(5, 0)).toBe(0);
  });

  it("writes milliseconds as seconds with one decimal", () => {
    expect(seconds(6200)).toBe("6.2");
    expect(seconds(0)).toBe("0.0");
  });
});

describe("UTC dates", () => {
  const original = process.env.TZ;

  afterEach(() => {
    process.env.TZ = original;
  });

  // The bug this guards against: `new Date("2026-10-08")` is midnight UTC, which in any
  // negative offset is still 7 October. A counter filed under the 8th would be drawn, and
  // read, as the 7th.
  for (const zone of ["UTC", "America/Los_Angeles", "Pacific/Kiritimati", "Asia/Kolkata"]) {
    it(`reads a calendar day the same in ${zone}`, () => {
      process.env.TZ = zone;
      expect(utcDay("2026-10-08")).toBe("8 Oct");
      expect(utcDay("2026-01-01")).toBe("1 Jan");
      expect(utcDay("2026-12-31")).toBe("31 Dec");
    });
  }

  it("writes the range line with one year at the end", () => {
    expect(utcRange("2026-10-08", "2026-10-21")).toBe("8 Oct – 21 Oct 2026");
  });

  it("counts down to the next UTC midnight, not the local one", () => {
    expect(untilUtcMidnight(new Date("2026-10-21T17:47:00Z"))).toBe("6 h 12 min");
    expect(untilUtcMidnight(new Date("2026-10-21T00:00:00Z"))).toBe("23 h 59 min");
  });
});

describe("range tabs", () => {
  it("takes the four documented ranges", () => {
    expect(parseRange("7")).toBe(7);
    expect(parseRange("90")).toBe(90);
  });

  it("falls back to 14 for anything else, because the URL is typed by hand", () => {
    expect(parseRange(null)).toBe(14);
    expect(parseRange("13")).toBe(14);
    expect(parseRange("abc")).toBe(14);
    expect(parseRange("-7")).toBe(14);
  });
});

describe("today's AI calls", () => {
  it("is the last day in the range, which the contract defines as today in UTC", () => {
    const data = stats({ days: [day("2026-10-20", { llmCalls: 9 }), day("2026-10-21", { llmCalls: 212 })] });
    expect(todayCalls(data)).toBe(212);
    expect(wholePercent(todayCalls(data), data.dailyLlmCap)).toBe(42);
  });

  it("is zero rather than undefined when the range is somehow empty", () => {
    expect(todayCalls(stats({ days: [] }))).toBe(0);
  });
});

describe("range totals", () => {
  it("sums each counter across the days", () => {
    const data = stats({
      days: [
        day("2026-10-20", { reportsCreated: 600, reportsFailed: 40, rateLimitRejections: 100, maskingConflicts: 20 }),
        day("2026-10-21", { reportsCreated: 433, reportsFailed: 25, rateLimitRejections: 62, maskingConflicts: 13 }),
      ],
    });

    expect(rangeTotals(data)).toEqual({
      created: 1033,
      failed: 65,
      rateLimited: 162,
      maskingConflicts: 33,
    });
    expect(percent(65, 1033)).toBe("6.3");
  });
});

describe("the charts' data", () => {
  it("labels each bar with its UTC day", () => {
    expect(callsPerDay(stats()).map((point) => point.label)).toEqual(["20 Oct", "21 Oct"]);
  });

  it("stacks finished = created − failed", () => {
    const data = stats({ days: [day("2026-10-21", { reportsCreated: 100, reportsFailed: 12 })] });
    expect(reportsPerDay(data)[0]).toMatchObject({ finished: 88, failed: 12 });
  });

  // The two counters move at different moments, so a day can briefly show more failures
  // than creations. A negative bar would render as a glitch rather than as the truth.
  it("never produces a negative bar when a day's failures outrun its creations", () => {
    const data = stats({ days: [day("2026-10-21", { reportsCreated: 2, reportsFailed: 5 })] });
    expect(reportsPerDay(data)[0]).toMatchObject({ finished: 0, failed: 5 });
  });
});

describe("failures by reason", () => {
  it("sorts by count, highest first, and names each code for an admin", () => {
    const data = stats({
      failuresByCode: { EXTRACTION_FAILED: 9, UNREADABLE: 27, NO_RESULTS_FOUND: 13 },
    });

    expect(failureRows(data)).toEqual([
      { code: "UNREADABLE", reason: "Couldn't read text", count: 27 },
      { code: "NO_RESULTS_FOUND", reason: "No lab values found", count: 13 },
      { code: "EXTRACTION_FAILED", reason: "Model output invalid twice", count: 9 },
    ]);
  });

  it("leaves out a code with no failures, and survives one it has never seen", () => {
    const data = stats({ failuresByCode: { UNREADABLE: 0, SOMETHING_NEW: 2 } });
    expect(failureRows(data)).toEqual([{ code: "SOMETHING_NEW", reason: "SOMETHING_NEW", count: 2 }]);
  });
});

describe("processing time by source", () => {
  it("names IMAGE 'Photo' and sorts slowest first", () => {
    const data = stats({ avgProcessingMsBySource: { TEXT: 4100, PDF: 6200, IMAGE: 9400 } });

    expect(processingRows(data)).toEqual([
      { source: "IMAGE", label: "Photo", ms: 9400 },
      { source: "PDF", label: "PDF", ms: 6200 },
      { source: "TEXT", label: "Pasted text", ms: 4100 },
    ]);
    expect(hasPhotoData(data)).toBe(true);
  });

  it("reports no photo data when IMAGE is absent, rather than a zero", () => {
    const data = stats({ avgProcessingMsBySource: { PDF: 6200, SAMPLE: 3900 } });
    expect(processingRows(data).map((row) => row.source)).toEqual(["PDF", "SAMPLE"]);
    expect(hasPhotoData(data)).toBe(false);
  });
});

describe("the table", () => {
  it("shows the newest day first, without reordering the response", () => {
    const data = stats();
    expect(tableRows(data).map((row) => row.date)).toEqual(["2026-10-21", "2026-10-20"]);
    expect(data.days.map((row) => row.date)).toEqual(["2026-10-20", "2026-10-21"]);
  });
});
