import { expect, test, type Page } from "@playwright/test";

import { REPORT_ID, backendUp, doneReport, landingReady, reportIs, seedTheme } from "./support";
import { adminStatsEndpoint, authEndpoints, googleStub, startSignedIn } from "./support-auth";

/**
 * The parts of the manual walkthrough a machine can hold down (7d LLD 4).
 *
 * These do not replace the keyboard and NVDA passes written up in `docs/accessibility.md`
 * — a person still has to listen to the thing — but a focus trap, a lost focus ring or a
 * 32px tap target is a regression a test can catch on every run, and it is the kind that
 * comes back quietly months after someone has checked it by hand once.
 */

async function adminPage(page: Page) {
  await googleStub(page);
  await backendUp(page);
  await authEndpoints(page, { role: "ADMIN" });
  await startSignedIn(page);
  await adminStatsEndpoint(page);
  await page.goto("/admin");
  await page.getByText("18 guest · 95 signed-in").waitFor();
}

/** What has focus, described the way a bug report would want it. */
async function focused(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return "(body)";
    const label = el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 40) ?? "";
    return `${el.tagName.toLowerCase()}${el.className ? "." + String(el.className).split(" ")[0] : ""} "${label}"`;
  });
}

test.describe("keyboard", () => {
  test("every control on the dashboard is reachable, in the order it is read", async ({ page }) => {
    await adminPage(page);

    const seen: string[] = [];
    for (let i = 0; i < 14; i += 1) {
      await page.keyboard.press("Tab");
      seen.push(await focused(page));
    }

    const joined = seen.join(" | ");
    // The four range tabs are one tab stop with arrow keys inside, which is the pattern a
    // tablist is supposed to follow; then the refresh button, then the disclosure.
    expect(joined).toContain("Refresh now");
    expect(joined).toMatch(/summary|Daily numbers/i);
    expect(seen).not.toContain("(body)");
  });

  test("the range tabs move with the arrow keys and keep one tab stop", async ({ page }) => {
    await adminPage(page);

    await page.getByRole("tab", { name: "14 days" }).focus();
    await page.keyboard.press("ArrowRight");

    await expect(page.getByRole("tab", { name: "30 days" })).toBeFocused();
    await expect(page).toHaveURL(/days=30/);
  });

  test("the chart is reachable and names itself", async ({ page }) => {
    await adminPage(page);

    const chart = page.locator(".recharts-surface").first();
    await expect(chart).toHaveAttribute("tabindex", "0");
    await expect(chart).toHaveAttribute(
      "aria-label",
      /AI calls per day\. A bar chart\..*Daily numbers as a table/,
    );
  });

  test("the scrolling table is reachable, named, and not a trap", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await adminPage(page);

    await page.getByText("Daily numbers as a table", { exact: true }).click();
    const region = page.getByRole("region", { name: /Daily numbers as a table, scrollable/ });
    await expect(region).toHaveAttribute("tabindex", "0");

    await region.focus();
    await expect(region).toBeFocused();
    // Out again in one press: a scroll container that could be entered and not left would
    // be a worse bug than the one it fixed.
    await page.keyboard.press("Tab");
    await expect(region).not.toBeFocused();
  });

  test("focus is always visible where it lands", async ({ page }) => {
    await adminPage(page);

    await page.getByRole("button", { name: "Refresh now" }).focus();
    const outline = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement as Element);
      return { width: style.outlineWidth, style: style.outlineStyle };
    });

    expect(outline.style).not.toBe("none");
    expect(parseFloat(outline.width)).toBeGreaterThanOrEqual(2);
  });

  test("Escape closes the phone menu and gives focus back to the button that opened it", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await googleStub(page);
    await backendUp(page);
    await landingReady(page);
    await page.goto("/");

    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();
  });
});

test.describe("touch targets", () => {
  /*
   * 44px is the project's own bar (LLD 4.6). WCAG 2.2 AA asks for 24×24 in 2.5.8 and 44×44
   * only at AAA, so this is the stricter of the two on purpose — and `hasTouch` is what
   * makes it a fair test, because the 44px rule is keyed off `pointer: coarse` rather than
   * off a narrow window. A 390px desktop browser is still a mouse.
   */
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  for (const [name, open] of [
    ["admin", adminPage],
    [
      "report",
      async (page: Page) => {
        await googleStub(page);
        await backendUp(page);
        await landingReady(page);
        await reportIs(page, doneReport());
        await page.goto(`/reports/${REPORT_ID}`);
        await page.getByRole("heading", { level: 1 }).first().waitFor();
      },
    ],
  ] as const) {
    test(`${name}: every control is at least 44px on its short side`, async ({ page }) => {
      await open(page);

      const small = await page.evaluate(() => {
        const targets = document.querySelectorAll<HTMLElement>(
          "button, a[href], summary, [role='tab'], input:not([type='hidden']), [tabindex='0']",
        );
        const bad: string[] = [];

        for (const target of targets) {
          const box = target.getBoundingClientRect();
          if (box.width === 0 || box.height === 0) continue;
          // Skip links are 1×1 until focused and are not pointer targets at all; the
          // keyboard tests above are what cover them.
          if (target.classList.contains("sr-only")) continue;
          // Inline links inside a paragraph are exempt in WCAG 2.2 (the "inline" exception):
          // making them 44px tall would pull the sentence apart.
          const inline = getComputedStyle(target).display === "inline";
          if (inline) continue;
          if (Math.min(box.width, box.height) < 44) {
            bad.push(
              `${target.tagName.toLowerCase()}.${String(target.className).split(" ")[0]} ` +
                `"${(target.getAttribute("aria-label") ?? target.textContent ?? "").trim().slice(0, 30)}" ` +
                `${Math.round(box.width)}×${Math.round(box.height)}`,
            );
          }
        }
        return bad;
      });

      expect(small).toEqual([]);
    });
  }
});

test.describe("zoom", () => {
  /*
   * 200% page zoom at 1280px, which reflows to a 640px CSS viewport.
   *
   * WCAG 1.4.10 is about content surviving a narrow viewport without a second scrollbar;
   * emulating the zoom by halving the viewport is the same arithmetic the browser does, and
   * it is reproducible in a way that a real zoom gesture is not.
   */
  test.use({ viewport: { width: 640, height: 512 } });

  for (const path of ["/", "/privacy", "/biomarkers/ldl-cholesterol", "/admin"]) {
    test(`${path} does not scroll sideways at 200% zoom`, async ({ page }) => {
      if (path === "/admin") {
        await adminPage(page);
      } else {
        await googleStub(page);
        await backendUp(page);
        await landingReady(page);
        await page.goto(path);
        await page.getByRole("heading", { level: 1 }).first().waitFor();
      }

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
    });
  }
});

test.describe("page titles", () => {
  test("every route has its own meaningful title", async ({ page }) => {
    await googleStub(page);
    await backendUp(page);
    await adminStatsEndpoint(page);
    await authEndpoints(page, { role: "ADMIN" });
    await startSignedIn(page);

    const titles = new Map<string, string>();
    for (const path of [
      "/",
      "/privacy",
      "/biomarkers",
      "/biomarkers/ldl-cholesterol",
      "/reports",
      "/trends",
      "/account",
      "/admin",
      "/no-such-page",
    ]) {
      await page.goto(path);
      titles.set(path, await page.title());
    }

    for (const [path, title] of titles) {
      expect(title, `${path} has no title`).not.toBe("");
      expect(title.length, `${path}'s title is too short to mean anything`).toBeGreaterThan(8);
    }

    // Unique: a tab strip of nine identical "Medi-Scan" entries helps nobody, and a screen
    // reader announces the title on every navigation.
    expect(new Set(titles.values()).size).toBe(titles.size);
  });
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("the charts draw themselves instead of animating in", async ({ page, context }) => {
    await seedTheme(context, "dark");
    await adminPage(page);

    // Measured on the first frame it is possible to measure: with reduced motion honoured
    // the bars are already at full height, with it ignored they would still be at zero.
    const heights = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".recharts-bar-rectangle path")).map((bar) =>
        Math.round(bar.getBoundingClientRect().height),
      ),
    );

    expect(heights.length).toBeGreaterThan(0);
    expect(Math.max(...heights)).toBeGreaterThan(20);
  });
});
