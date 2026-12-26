import { test, type Page } from "@playwright/test";

import { backendUp, seedTheme } from "./support";
import { adminStatsEndpoint, authEndpoints, googleStub, startSignedIn } from "./support-auth";

/**
 * Pictures of the admin dashboard, for the visual review against `admin-dashboard--01`
 * and `--02`.
 *
 * Not assertions, for the same reason as the 7a and 7c sets. The fixture carries the
 * mockup's own figures — 212 of 500, 1,033 created, 65 failed, 37 users, 18 + 95 stored —
 * so the comparison is like for like and a difference means a difference in the design.
 */

const OUT = "e2e/__screenshots__";

/**
 * Every shot is taken with reduced motion on, and that is the fix for a real problem.
 *
 * `fullPage` makes Chromium resize the page, Recharts' responsive container re-measures,
 * and the bars restart their entrance animation from zero height — so the capture caught
 * two empty plots and looked exactly like a charting bug. Recharts' `isAnimationActive`
 * defaults to `"auto"`, which honours `prefers-reduced-motion`, so asking for reduced
 * motion draws the bars at their final height immediately. The picture is then of the
 * chart rather than of a moment in it, and it doubles as the evidence for the reduced-
 * motion row of the accessibility matrix.
 */
test.use({ reducedMotion: "reduce" });

const WIDTHS = [
  { label: "1440", width: 1440, height: 1400 },
  { label: "390", width: 390, height: 900 },
];

async function openDashboard(page: Page) {
  await googleStub(page);
  await authEndpoints(page, { role: "ADMIN" });
  await adminStatsEndpoint(page);
  await backendUp(page);
  await startSignedIn(page);

  await page.goto("/admin");
  await page.getByText("18 guest · 95 signed-in").waitFor();
  await settled(page);
}

/**
 * Waits for the bars to stop growing, rather than guessing how long that takes.
 *
 * Recharts grows its bars in on mount. A fixed timeout raced it — under two parallel
 * workers one run captured the charts at the first frame and produced a picture of two
 * empty plots, which looked exactly like a bug in the charts and was not one.
 */
async function settled(page: Page) {
  const heights = () =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll(".recharts-bar-rectangle path")).map((bar) =>
        Math.round(bar.getBoundingClientRect().height),
      ),
    );

  let previous = await heights();
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await page.waitForTimeout(150);
    const current = await heights();
    const grown = current.length > 0 && current.some((height) => height > 1);
    if (grown && JSON.stringify(current) === JSON.stringify(previous)) return;
    previous = current;
  }
  throw new Error("The chart bars never settled.");
}

for (const theme of ["dark", "light"] as const) {
  for (const { label, width, height } of WIDTHS) {
    test(`admin dashboard, ${label}, ${theme}`, async ({ page, context }) => {
      await seedTheme(context, theme);
      await page.setViewportSize({ width, height });
      await openDashboard(page);

      await page.screenshot({
        path: `${OUT}/admin-${label}-${theme}.png`,
        fullPage: true,
      });
    });
  }
}

test("admin dashboard with the table open, 1440, dark", async ({ page, context }) => {
  await seedTheme(context, "dark");
  await page.setViewportSize({ width: 1440, height: 1400 });
  await openDashboard(page);

  await page.getByText("Daily numbers as a table", { exact: true }).click();
  await page.getByRole("table").waitFor();

  await page.screenshot({ path: `${OUT}/admin-table-open-1440-dark.png`, fullPage: true });
});

test("admin, the 403 a signed-in user gets, 1440, dark", async ({ page, context }) => {
  await seedTheme(context, "dark");
  await page.setViewportSize({ width: 1440, height: 900 });

  await googleStub(page);
  await authEndpoints(page, { role: "USER" });
  await adminStatsEndpoint(page, { status: 403 });
  await backendUp(page);
  await startSignedIn(page);

  await page.goto("/admin");
  await page.getByRole("heading", { name: /This page is for admins only/ }).waitFor();

  await page.screenshot({ path: `${OUT}/admin-403-1440-dark.png`, fullPage: true });
});

test("admin, the sign-in card a guest gets, 1440, dark", async ({ page, context }) => {
  await seedTheme(context, "dark");
  await page.setViewportSize({ width: 1440, height: 900 });

  await googleStub(page);
  await authEndpoints(page);
  await adminStatsEndpoint(page);
  await backendUp(page);

  await page.goto("/admin");
  await page.getByRole("heading", { name: /Sign in to see the dashboard/ }).waitFor();

  await page.screenshot({ path: `${OUT}/admin-signedout-1440-dark.png`, fullPage: true });
});
