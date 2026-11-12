import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import {
  REPORT_ID,
  backendUp,
  chatAnswers,
  doneReport,
  failedReport,
  landingReady,
  processingReport,
  reportIs,
  seedTheme,
} from "./support";
import {
  adminStatsEndpoint,
  authEndpoints,
  googleStub,
  listItem,
  reportList,
  startSignedIn,
  trendEndpoints,
} from "./support-auth";

/**
 * The accessibility matrix (7d LLD 4, D7).
 *
 * <strong>Every route, every state worth testing, both themes, both widths, and zero
 * violations at any impact level.</strong> That last part is the difference from the 7a and
 * 7c specs this replaces: they filtered to `serious` and `critical`, which let a whole class
 * of real defect — a missing table caption, a duplicated landmark, an `aria-hidden` element
 * holding the only copy of some text — pass as "moderate" and never be seen.
 *
 * WCAG 2.2 AA is the target, so the 2.2 tags are included. axe cannot check everything in
 * them; what it cannot check is in the manual walkthrough in `docs/accessibility.md`, and
 * that document is part of this pass rather than a nicety alongside it.
 */

const VIEWPORTS = [
  { label: "1440", width: 1440, height: 900 },
  { label: "390", width: 390, height: 844 },
] as const;

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

async function noViolations(page: Page, state: string) {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();

  // The rule, the impact, the selector and axe's own summary: a failure has to say what to
  // fix, or the next person re-derives it from a rule id and a shrug.
  expect(
    results.violations.flatMap((violation) =>
      violation.nodes.map(
        (node) =>
          `${state} — ${violation.id} (${violation.impact}): ${node.target.join(" ")} — ${violation.help}`,
      ),
    ),
  ).toEqual([]);
}

/** A guest with the backend up and Google replaced. */
async function guest(page: Page) {
  await googleStub(page);
  await backendUp(page);
}

/** Signed in as a USER, with history and trends answered. */
async function user(page: Page, options: { role?: "USER" | "ADMIN"; markers?: unknown[] } = {}) {
  await googleStub(page);
  await backendUp(page);
  await authEndpoints(page, { role: options.role ?? "USER", reportCount: 14 });
  await startSignedIn(page);
  await reportList(page, {
    all: Array.from({ length: 6 }, (_, index) =>
      listItem({
        id: `0000000${index}-0000-4000-8000-00000000000${index}`,
        ...(index === 1 ? { status: "PROCESSING", counts: null, collectedOn: null } : {}),
        ...(index === 2 ? { status: "FAILED", counts: null, errorCode: "UNREADABLE" } : {}),
      }),
    ),
    DONE: [],
    PENDING: [],
    PROCESSING: [],
    FAILED: [],
  });
  await trendEndpoints(page, options.markers ? { markers: options.markers } : {});
}

interface State {
  name: string;
  /** Some states only exist at one width; the phone chat view is a screen of its own. */
  only?: "1440" | "390";
  run: (page: Page, width: number) => Promise<void>;
}

const STATES: State[] = [
  {
    name: "landing, guest",
    run: async (page) => {
      await guest(page);
      await landingReady(page);
      await page.goto("/");
      await page.getByRole("heading", { level: 1 }).first().waitFor();
    },
  },
  {
    name: "landing, signed in",
    run: async (page, width) => {
      await user(page);
      await landingReady(page);
      await page.goto("/");

      // The account pill is a desktop header slot; on a phone it lives in the menu sheet,
      // so that is where the signed-in state has to be waited for — and opening the sheet
      // covers the signed-in phone menu, which is a state in its own right.
      if (width < 700) {
        await page.getByRole("button", { name: "Open menu" }).click();
        await page.getByRole("dialog").waitFor();
      }
      await page.getByRole("link", { name: /your account/ }).waitFor();
    },
  },
  {
    name: "privacy",
    run: async (page) => {
      await guest(page);
      await page.goto("/privacy");
      await page.getByRole("heading", { level: 1 }).first().waitFor();
    },
  },
  {
    name: "biomarker index",
    run: async (page) => {
      await guest(page);
      await page.goto("/biomarkers");
      await page.getByRole("heading", { level: 1 }).first().waitFor();
    },
  },
  {
    name: "biomarker page",
    run: async (page) => {
      await guest(page);
      await page.goto("/biomarkers/ldl-cholesterol");
      await page.getByRole("heading", { level: 1 }).first().waitFor();
    },
  },
  {
    name: "404",
    run: async (page) => {
      await guest(page);
      await page.goto("/no-such-page");
      await page.getByText("This page doesn't exist.").waitFor();
    },
  },
  {
    name: "mobile menu open",
    only: "390",
    run: async (page) => {
      await guest(page);
      await landingReady(page);
      await page.goto("/");
      await page.getByRole("button", { name: "Open menu" }).click();
      await page.getByRole("dialog").waitFor();
    },
  },
  {
    name: "my reports, guest and empty",
    run: async (page) => {
      await guest(page);
      await page.route("**/api/reports?**", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ items: [], page: 0, size: 6, totalItems: 0, totalPages: 0 }),
        }),
      );
      await page.goto("/reports");
      await page.getByRole("heading", { level: 1 }).first().waitFor();
    },
  },
  {
    name: "my reports, signed in and full",
    run: async (page) => {
      await user(page);
      await page.goto("/reports");
      await page.getByRole("list", { name: "Your reports" }).waitFor();
    },
  },
  {
    name: "report, done",
    run: async (page) => {
      await guest(page);
      await landingReady(page);
      await reportIs(page, doneReport());
      await page.goto(`/reports/${REPORT_ID}`);
      await page.getByRole("heading", { level: 1 }).first().waitFor();
    },
  },
  {
    name: "report, done, chat answered",
    run: async (page, width) => {
      await guest(page);
      await landingReady(page);
      await reportIs(page, doneReport());
      await chatAnswers(page, {
        tokens: ["Your LDL Cholesterol is 162 mg/dL.", " It has an H flag, which means HIGH."],
        pages: [{ slug: "ldl-cholesterol", title: "LDL Cholesterol", heading: "What it measures" }],
      });
      await page.goto(`/reports/${REPORT_ID}`);

      // On a phone the chat is a screen of its own, reached from the results; on the desktop
      // it is the right-hand column and is already there.
      if (width < 700) {
        await page.getByRole("button", { name: /Ask about this report/ }).first().click();
      }
      await page.getByRole("heading", { name: "Ask about this report" }).waitFor();
      await page.getByRole("button", { name: "Why is my Total Cholesterol flagged?" }).click();
      await page.getByText(/H flag/).waitFor();
    },
  },
  {
    name: "report, processing",
    run: async (page) => {
      await guest(page);
      await landingReady(page);
      await reportIs(page, processingReport());
      await page.goto(`/reports/${REPORT_ID}`);
      await page.getByRole("heading", { level: 1 }).first().waitFor();
    },
  },
  {
    name: "report, failed",
    run: async (page) => {
      await guest(page);
      await landingReady(page);
      await reportIs(page, failedReport("UNREADABLE"));
      await page.goto(`/reports/${REPORT_ID}`);
      await page.getByRole("heading", { level: 1 }).first().waitFor();
    },
  },
  {
    name: "report, not found",
    run: async (page) => {
      await guest(page);
      await landingReady(page);
      await page.route(`**/api/reports/${REPORT_ID}`, (route) =>
        route.fulfill({
          status: 404,
          contentType: "application/problem+json",
          body: JSON.stringify({
            type: "about:blank",
            title: "Not found",
            status: 404,
            detail: "No such report.",
            code: "REPORT_NOT_FOUND",
            requestId: "a11y",
          }),
        }),
      );
      await page.goto(`/reports/${REPORT_ID}`);
      await page.getByText("We can't find this report.").waitFor();
    },
  },
  {
    name: "trends, guest sign-in card",
    run: async (page) => {
      await guest(page);
      await page.goto("/trends");
      await page.getByRole("heading", { name: /Sign in to see trends/ }).waitFor();
    },
  },
  {
    name: "trends, chart",
    run: async (page) => {
      await user(page);
      await page.goto("/trends");
      await page.locator(".ms-chart svg").first().waitFor();
    },
  },
  {
    name: "trends, table",
    run: async (page) => {
      await user(page);
      await page.goto("/trends");
      await page.getByRole("tab", { name: "Table" }).click();
      await page.locator("#main table").first().waitFor();
    },
  },
  {
    name: "trends, nothing to compare yet",
    run: async (page) => {
      await user(page, { markers: [] });
      await page.goto("/trends");
      await page.getByText("Nothing to compare yet.").waitFor();
    },
  },
  {
    name: "account, guest",
    run: async (page) => {
      await guest(page);
      await page.goto("/account");
      await page.getByRole("heading", { level: 1 }).first().waitFor();
    },
  },
  {
    name: "account, signed in",
    run: async (page) => {
      await user(page);
      await page.goto("/account");
      await page.getByText("What Medi-Scan keeps about you").waitFor();
    },
  },
  {
    name: "account, delete confirm open",
    run: async (page) => {
      await user(page);
      await page.goto("/account");
      await page.getByRole("button", { name: /Delete account/ }).click();
      await page.getByRole("checkbox").waitFor();
    },
  },
  {
    name: "admin, dashboard",
    run: async (page) => {
      await user(page, { role: "ADMIN" });
      await adminStatsEndpoint(page);
      await page.goto("/admin");
      await page.getByText("18 guest · 95 signed-in").waitFor();
    },
  },
  {
    name: "admin, dashboard with the table open",
    run: async (page) => {
      await user(page, { role: "ADMIN" });
      await adminStatsEndpoint(page);
      await page.goto("/admin");
      await page.getByText("Daily numbers as a table", { exact: true }).click();
      await page.getByRole("table").waitFor();
    },
  },
  {
    /*
     * The two warning states, which the ordinary fixture never reaches.
     *
     * Both print text in `--status-warn`, and neither appeared anywhere else in this
     * matrix: the dashboard fixture has zero guard stops and sits at 42% of the cap, so a
     * contrast failure in the one colour reserved for "look at this" would have gone
     * unmeasured by a run that passed 102 times.
     */
    name: "admin, both warning states showing",
    run: async (page) => {
      await user(page, { role: "ADMIN" });
      const { adminStats } = await import("./support-auth");
      await adminStatsEndpoint(page, {
        body: adminStats({
          dailyLlmCap: 240,
          chat: { answers: 140, cacheHits: 31, declined: 9, notInContext: 14, numberStops: 3 },
        }),
      });
      await page.goto("/admin");
      await page.getByText("3 stopped by the number guard").waitFor();
    },
  },
  {
    name: "admin, 403 for a user",
    run: async (page) => {
      await user(page);
      await adminStatsEndpoint(page, { status: 403 });
      await page.goto("/admin");
      await page.getByText("This page is for admins only.").waitFor();
    },
  },
  {
    name: "admin, sign-in card for a guest",
    run: async (page) => {
      await guest(page);
      await page.goto("/admin");
      await page.getByRole("heading", { name: /Sign in to see the dashboard/ }).waitFor();
    },
  },
  /*
   * No `/dev/components` state.
   *
   * It was here, and it was checking nothing: the gallery calls `notFound()` when
   * `NODE_ENV` is production, this suite runs against a production build, and the state
   * waited for an `<h1>` — which the 404 page duly provided. Four green runs of the
   * 404 page wearing the gallery's name. The 404 itself is already covered above.
   */
];

for (const state of STATES) {
  for (const viewport of VIEWPORTS) {
    if (state.only && state.only !== viewport.label) continue;

    for (const theme of ["dark", "light"] as const) {
      test(`${state.name} — ${viewport.label} ${theme}`, async ({ page, context }) => {
        await seedTheme(context, theme);
        await page.setViewportSize({ width: viewport.width, height: viewport.height });

        await state.run(page, viewport.width);

        await noViolations(page, `${state.name} @ ${viewport.label} ${theme}`);
      });
    }
  }
}
