import type { Page, Route } from "@playwright/test";

import { API } from "./support";

/**
 * Everything the 7c specs need: a stand-in for Google, and the five auth endpoints.
 *
 * <strong>Google is replaced, not called.</strong> `accounts.google.com/gsi/client` is
 * intercepted and answered with a small script that defines the same four functions the app
 * uses. Nothing in this suite reaches Google, which is what makes it runnable offline, in CI,
 * and without anyone's account.
 */

export const GSI_SRC = "https://accounts.google.com/gsi/client";
export const ID_TOKEN = "e2e-google-id-token";

export const REFRESH_KEY = "ms.refresh";
export const TAB_KEY = "ms.tab";

/** The display name every signed-in fixture uses. */
export const USER_NAME = "Saq";

/**
 * The stub that stands in for Google Identity Services.
 *
 * Deliberately the same shape as the real thing — `initialize`, `prompt`, `renderButton`,
 * `disableAutoSelect` — so the app is exercised exactly as it would be, and the only thing
 * that changes is where the credential comes from. `window.__gis` is the handle the tests
 * use to see what was asked of it.
 */
const GSI_STUB = `
(() => {
  const state = {
    prompted: 0,
    rendered: 0,
    disabled: false,
    initialised: 0,
    callback: null,
    clientId: null,
  };
  window.__gis = state;

  function deliver() {
    if (state.callback && !state.disabled) state.callback({ credential: ${JSON.stringify(ID_TOKEN)} });
  }
  window.__gisDeliver = deliver;

  window.google = {
    accounts: {
      id: {
        initialize(config) {
          state.initialised += 1;
          state.callback = config.callback;
          state.clientId = config.client_id;
          state.autoSelect = config.auto_select;
        },
        prompt() {
          state.prompted += 1;
          // Stands in for One Tap signing a returning visitor in without a click. Off unless
          // the test asks for it, because that is also how Google behaves most of the time.
          if (window.__gisAutoSignIn && !state.disabled) setTimeout(deliver, 20);
        },
        renderButton(parent) {
          state.rendered += 1;
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = "Sign in with Google";
          button.addEventListener("click", deliver);
          parent.replaceChildren(button);
        },
        disableAutoSelect() {
          state.disabled = true;
        },
      },
    },
  };
})();
`;

/**
 * Serves the stub in place of Google's library.
 *
 * `autoSignIn` makes One Tap hand over a credential on its own, which is the only way to
 * exercise the returning-visitor path without a real Google session.
 */
export async function googleStub(page: Page, options: { autoSignIn?: boolean } = {}) {
  if (options.autoSignIn) {
    await page.addInitScript(() => {
      (window as unknown as { __gisAutoSignIn: boolean }).__gisAutoSignIn = true;
    });
  }

  await page.route(`${GSI_SRC}*`, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: GSI_STUB,
    }),
  );
}

export function tokens(over: Record<string, unknown> = {}) {
  return {
    accessToken: "e2e-access-token",
    accessTokenExpiresAt: new Date(Date.now() + 900_000).toISOString(),
    refreshToken: "e2e-refresh-token",
    refreshTokenExpiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    user: {
      id: "11111111-2222-3333-4444-555555555555",
      displayName: USER_NAME,
      role: "USER",
      createdAt: "2026-10-02T09:30:00Z",
    },
    ...over,
  };
}

export interface AuthOptions {
  claimedReportCount?: number;
  newUser?: boolean;
  reportCount?: number;
  /** Which role the tokens carry. `ADMIN` is what the 7d dashboard specs sign in as. */
  role?: "USER" | "ADMIN";
  /** Count the calls each endpoint received, so a test can prove "exactly once". */
  calls?: Record<string, number>;
}

/** The five auth endpoints, answering as the contract says they do. */
export async function authEndpoints(page: Page, options: AuthOptions = {}) {
  const role = options.role ?? "USER";
  const calls = options.calls ?? {};
  const bump = (key: string) => {
    calls[key] = (calls[key] ?? 0) + 1;
  };

  await page.route(`${API}/api/auth/google`, (route: Route) => {
    bump("google");
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        tokens({
          claimedReportCount: options.claimedReportCount ?? 0,
          newUser: options.newUser ?? false,
          user: { ...tokens().user, role },
        }),
      ),
    });
  });

  await page.route(`${API}/api/auth/refresh`, (route: Route) => {
    bump("refresh");
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(tokens({ user: { ...tokens().user, role } })),
    });
  });

  await page.route(`${API}/api/auth/logout`, (route: Route) => {
    bump("logout");
    return route.fulfill({ status: 204, body: "" });
  });

  await page.route(`${API}/api/me`, (route: Route) => {
    if (route.request().method() === "DELETE") {
      bump("deleteMe");
      return route.fulfill({ status: 204, body: "" });
    }
    bump("me");
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: "11111111-2222-3333-4444-555555555555",
        displayName: USER_NAME,
        role,
        createdAt: "2026-10-02T09:30:00Z",
        reportCount: options.reportCount ?? 3,
      }),
    });
  });

  return calls;
}

/** Puts a refresh token in the tab before anything runs, so it starts signed in. */
export async function startSignedIn(page: Page) {
  await page.addInitScript(
    ([key, value]) => {
      try {
        window.sessionStorage.setItem(key, value);
      } catch {
        // Storage blocked; the test will see a guest and fail loudly, which is correct.
      }
    },
    [REFRESH_KEY, "e2e-refresh-token-from-before"],
  );
}

export function listItem(over: Record<string, unknown> = {}) {
  return {
    id: "6f1c2a9e-3b4d-4e8f-9a1b-2c3d4e5f6a7b",
    status: "DONE",
    sourceType: "PDF",
    createdAt: "2026-10-12T09:31:00Z",
    expiresAt: new Date(Date.now() + 30 * 86_400_000 + 60_000).toISOString(),
    collectedOn: "2026-09-28",
    counts: { total: 5, low: 0, normal: 3, high: 2, unknown: 0 },
    errorCode: null,
    ...over,
  };
}

/**
 * `GET /api/reports` for every status the page asks about.
 *
 * Keyed by status so a test can give the Processing tab two different lists and watch them
 * merge, which is the one piece of paging the client does itself.
 */
export async function reportList(
  page: Page,
  byStatus: Record<string, unknown[]>,
  pageSize = 6,
) {
  await page.route(`${API}/api/reports?**`, (route: Route) => {
    const url = new URL(route.request().url());
    const status = url.searchParams.get("status") ?? "all";
    const wanted = Number(url.searchParams.get("page") ?? "0");
    const size = Number(url.searchParams.get("size") ?? String(pageSize));

    const all = byStatus[status] ?? [];
    const start = wanted * size;

    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        items: all.slice(start, start + size),
        page: wanted,
        size,
        totalItems: all.length,
        totalPages: Math.max(1, Math.ceil(all.length / size)),
      }),
    });
  });
}

export function trendPoint(over: Record<string, unknown> = {}) {
  return {
    reportId: "6f1c2a9e-3b4d-4e8f-9a1b-2c3d4e5f6a7b",
    date: "2026-03-14",
    dateSource: "COLLECTED",
    value: 148,
    refLow: null,
    refHigh: 100,
    flag: "HIGH",
    ...over,
  };
}

export const LDL_TREND = {
  marker: "ldl-cholesterol",
  displayName: "LDL Cholesterol",
  series: [
    {
      unit: "mg/dL",
      points: [
        trendPoint({ date: "2026-03-14", value: 148 }),
        trendPoint({ date: "2026-06-20", value: 155 }),
        trendPoint({ date: "2026-09-28", value: 162 }),
      ],
    },
  ],
};

/** Both trend endpoints. `markers` empty is the "nothing to compare yet" case. */
export async function trendEndpoints(
  page: Page,
  options: { markers?: unknown[]; trends?: Record<string, unknown> } = {},
) {
  await page.route(`${API}/api/trends/markers`, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        options.markers ?? [
          { marker: "ldl-cholesterol", displayName: "LDL Cholesterol", reportCount: 3 },
          { marker: "tsh", displayName: "TSH", reportCount: 2 },
        ],
      ),
    }),
  );

  await page.route(`${API}/api/trends?**`, (route: Route) => {
    const marker = new URL(route.request().url()).searchParams.get("marker") ?? "";
    const body = options.trends?.[marker] ?? (marker === "ldl-cholesterol" ? LDL_TREND : null);

    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body ?? { marker, displayName: marker, series: [] }),
    });
  });
}

/** What the tab is holding, for the storage assertions. */
export async function storageKeys(page: Page) {
  return page.evaluate(() => ({
    local: Object.keys(window.localStorage).sort(),
    session: Object.keys(window.sessionStorage).sort(),
  }));
}

/**
 * `GET /api/admin/stats`, with the mockup's own figures (7d).
 *
 * The numbers are `admin-dashboard--01`'s, so a screenshot can be held against the mockup
 * like for like. The per-day rows are generated rather than written out: fourteen days of
 * fourteen counters is noise, and what the specs check is the arithmetic over them.
 */
export function adminStats(over: Record<string, unknown> = {}) {
  const days = Array.from({ length: 14 }, (_, i) => {
    const date = new Date(Date.UTC(2026, 9, 8 + i));
    const created = [88, 84, 52, 50, 68, 64, 124, 60, 52, 43, 57, 110, 107, 74][i];
    const failed = [6, 5, 4, 3, 5, 4, 8, 4, 3, 2, 4, 6, 6, 5][i];
    return {
      date: date.toISOString().slice(0, 10),
      llmCalls: [305, 298, 182, 171, 248, 205, 455, 192, 186, 158, 190, 338, 336, 212][i],
      inputTokens: 418230 + i * 1000,
      outputTokens: 61204 + i * 100,
      reportsCreated: created,
      reportsFailed: failed,
      rateLimitRejections: [14, 9, 11, 8, 12, 10, 22, 9, 11, 7, 10, 16, 15, 8][i],
      maskingConflicts: [3, 2, 2, 1, 3, 2, 5, 2, 2, 1, 2, 4, 3, 1][i],
      chatAnswers: [12, 10, 6, 5, 9, 7, 18, 6, 7, 5, 8, 15, 14, 18][i],
      chatCacheHits: [3, 2, 1, 1, 2, 2, 4, 1, 2, 1, 2, 4, 3, 3][i],
      chatDeclined: [1, 0, 1, 0, 1, 0, 2, 0, 1, 0, 1, 1, 0, 1][i],
      chatNotInContext: [2, 1, 0, 1, 1, 1, 3, 0, 1, 1, 1, 1, 1, 0][i],
      chatNumberStops: 0,
      ocrLowConfidenceValues: [4, 0, 2, 0, 3, 0, 5, 0, 2, 0, 1, 3, 2, 0][i],
    };
  });

  return {
    from: "2026-10-08",
    to: "2026-10-21",
    dailyLlmCap: 500,
    days,
    failuresByCode: {
      UNREADABLE: 27,
      NO_RESULTS_FOUND: 13,
      EXTRACTION_FAILED: 9,
      DOCUMENT_TOO_LONG: 7,
      LLM_UNAVAILABLE: 5,
      CAPACITY: 3,
      INTERRUPTED: 1,
    },
    avgProcessingMsBySource: { PDF: 6200, TEXT: 4100, SAMPLE: 3900 },
    users: { total: 37, activeLast7Days: 12 },
    activeReports: { guest: 18, user: 95 },
    chat: { answers: 140, cacheHits: 31, declined: 9, notInContext: 14, numberStops: 0 },
    ocrLowConfidenceValues: 22,
    ...over,
  };
}

/** Serves the stats endpoint, or refuses it, and records the ranges that were asked for. */
export async function adminStatsEndpoint(
  page: Page,
  options: {
    /**
     * A function is read on every request, so a test can change what the endpoint returns
     * without unrouting and re-routing. That matters here: the dashboard refetches on its
     * own, and swapping routes underneath a request in flight is a race that passes alone
     * and fails under load.
     */
    body?: Record<string, unknown> | (() => Record<string, unknown>);
    status?: number;
    ranges?: string[];
  } = {},
) {
  await page.route(`${API}/api/admin/stats*`, (route: Route) => {
    const days = new URL(route.request().url()).searchParams.get("days") ?? "";
    options.ranges?.push(days);

    if (options.status && options.status !== 200) {
      return route.fulfill({
        status: options.status,
        contentType: "application/problem+json",
        body: JSON.stringify({
          type: "about:blank",
          title: "Forbidden",
          status: options.status,
          detail: "Admins only.",
          code: options.status === 403 ? "FORBIDDEN" : "INTERNAL_ERROR",
          requestId: "e2e-request",
        }),
      });
    }

    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        typeof options.body === "function" ? options.body() : (options.body ?? adminStats()),
      ),
    });
  });
}
