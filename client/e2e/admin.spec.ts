import { expect, test } from "@playwright/test";

import { backendUp, seedTheme } from "./support";
import { adminStats, adminStatsEndpoint, authEndpoints, googleStub, startSignedIn } from "./support-auth";

/**
 * The admin dashboard, against a production build with the backend mocked (7d LLD 8).
 *
 * The three ways in are the point of most of this: the page is not the protection — the API
 * is — but a page that showed a non-admin an empty dashboard, or a guest a 403, would be
 * telling them something untrue about their own account.
 */

test.describe("who gets in", () => {
  test("an admin sees the dashboard", async ({ page }) => {
    await googleStub(page);
    await authEndpoints(page, { role: "ADMIN" });
    await adminStatsEndpoint(page);
    await backendUp(page);
    await startSignedIn(page);

    await page.goto("/admin");

    await expect(page.getByRole("heading", { name: /Usage dashboard/ })).toBeVisible();
    await expect(page.getByText("of 500 daily cap")).toBeVisible();
    await expect(page.getByText("18 guest · 95 signed-in")).toBeVisible();
  });

  test("a signed-in user gets the 403 screen, not an empty dashboard", async ({ page }) => {
    await googleStub(page);
    await authEndpoints(page, { role: "USER" });
    await adminStatsEndpoint(page, { status: 403 });
    await backendUp(page);
    await startSignedIn(page);

    await page.goto("/admin");

    await expect(page.getByRole("heading", { name: /This page is for admins only/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "Your account", exact: true })).toBeVisible();
  });

  test("a guest gets the sign-in card, not a 403 about an account they don't have", async ({
    page,
  }) => {
    await googleStub(page);
    await authEndpoints(page);
    await adminStatsEndpoint(page);
    await backendUp(page);

    await page.goto("/admin");

    await expect(page.getByRole("heading", { name: /Sign in to see the dashboard/ })).toBeVisible();
  });

  test("the Admin link is in the nav for an admin and absent for a user", async ({
    page,
    viewport,
  }) => {
    await googleStub(page);
    await authEndpoints(page, { role: "ADMIN" });
    await backendUp(page);
    await startSignedIn(page);

    // On a phone the nav lives in the menu sheet, so that is where the link has to be
    // looked for — the desktop bar is not rendered at all below `lg`.
    const phone = (viewport?.width ?? 0) < 700;
    const openNav = async () => {
      if (phone) await page.getByRole("button", { name: "Open menu" }).click();
      return page.getByRole("navigation", { name: "Main" });
    };

    await page.goto("/");
    await expect((await openNav()).getByRole("link", { name: "Admin" })).toBeVisible();

    // And on the dashboard itself the tag replaces it, so nothing is said twice.
    await page.goto("/admin");
    await expect((await openNav()).getByRole("link", { name: "Admin" })).toHaveCount(0);
    if (phone) await page.keyboard.press("Escape");
    await expect(page.getByText("Admin", { exact: true }).first()).toBeVisible();
  });
});

test.describe("the dashboard", () => {
  test.beforeEach(async ({ page }) => {
    await googleStub(page);
    await authEndpoints(page, { role: "ADMIN" });
    await backendUp(page);
    await startSignedIn(page);
  });

  test("switches range, and asks the server for the range it shows", async ({ page }) => {
    const ranges: string[] = [];
    await adminStatsEndpoint(page, { ranges });

    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: /Usage dashboard/ })).toBeVisible();
    await expect.poll(() => ranges).toContain("14");

    await page.getByRole("tab", { name: "30 days" }).click();
    await expect.poll(() => ranges).toContain("30");
    await expect(page).toHaveURL(/days=30/);

    // And the choice survives a reload, because it is in the URL and not in memory.
    await page.reload();
    await expect(page.getByRole("tab", { name: "30 days" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  test("opens the daily numbers table, with the 2.7 columns in it", async ({ page }) => {
    await adminStatsEndpoint(page);
    await page.goto("/admin");

    const summary = page.getByText("Daily numbers as a table", { exact: true });
    await expect(summary).toBeVisible();
    await expect(page.getByRole("table")).toBeHidden();

    await summary.click();

    await expect(page.getByRole("table")).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Guard stops" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "OCR unclear" })).toBeVisible();
    // Newest first.
    await expect(page.getByRole("row").nth(1)).toContainText("21 Oct");
  });

  test("shows the number-guard line only once an answer has been stopped", async ({ page }) => {
    // One route, a body that changes. Unrouting and re-routing mid-test raced the
    // dashboard's own refetch and failed under parallel workers while passing alone.
    let stops = 0;
    await adminStatsEndpoint(page, {
      body: () =>
        adminStats({
          chat: { answers: 140, cacheHits: 31, declined: 9, notInContext: 14, numberStops: stops },
        }),
    });

    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: /Usage dashboard/ })).toBeVisible();
    await expect(page.getByText(/stopped by the number guard/)).toHaveCount(0);

    stops = 2;
    await page.getByRole("button", { name: "Refresh now" }).click();

    await expect(page.getByText("2 stopped by the number guard")).toBeVisible();
  });

  test("never prints anything that could identify a report or a person", async ({ page }) => {
    await adminStatsEndpoint(page);
    await page.goto("/admin");
    await page.getByText("Daily numbers as a table", { exact: true }).click();

    const text = (await page.locator("body").innerText()).toLowerCase();

    expect(text).toContain("never shows report contents, report ids or user names");
    // No UUID anywhere on the page, which is the shape every id in this system has.
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/);
  });
});

test.describe("the phone layout", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("stacks, and never scrolls the page sideways", async ({ page }) => {
    await googleStub(page);
    await authEndpoints(page, { role: "ADMIN" });
    await adminStatsEndpoint(page);
    await backendUp(page);
    await startSignedIn(page);

    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: /Usage dashboard/ })).toBeVisible();

    // The table is the widest thing on the page by far: it has to scroll inside its card.
    await page.getByText("Daily numbers as a table", { exact: true }).click();
    await expect(page.getByRole("table")).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});

test.describe("when the numbers do not load", () => {
  test("offers a retry instead of an empty page", async ({ page }) => {
    await googleStub(page);
    await authEndpoints(page, { role: "ADMIN" });
    await adminStatsEndpoint(page, { status: 500 });
    await backendUp(page);
    await startSignedIn(page);
    await seedTheme(page.context(), "dark");

    await page.goto("/admin");

    await expect(page.getByText("Couldn't load the numbers.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });
});
