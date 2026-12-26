#!/usr/bin/env node
/**
 * Lighthouse against the production build, with the Phase 7d targets (LLD D8).
 *
 * Exits non-zero on a miss, so this is a gate rather than a report. Run it against a
 * server you started yourself:
 *
 *   npm run build && npx next start --port 3310
 *   npm run lighthouse
 *
 * <strong>Start the backend too, or stub it.</strong> Measuring with nothing on :8080 is
 * what produced this phase's first baseline, and it was wrong in three directions at once:
 * every route burned three failed fetches and their retries, the "waking up" banner fired
 * and moved the page, and the console filled with connection errors. The landing page
 * scored 83 that way and 92 with a backend answering — the same build, the same machine.
 *
 * Mobile profile with Lighthouse's default throttling, which is the slow end of what a
 * phone on mobile data does. Numbers from a laptop plugged into mains are not the point.
 */

import { writeFile, mkdir } from "node:fs/promises";

const BASE = process.env.LH_BASE ?? "http://localhost:3310";
const OUT = process.env.LH_OUT ?? ".lighthouse";

/**
 * The targets, from `docs/phase-7d-lld.md` D8.
 *
 * `/reports` is not in D8's list either — it names "a report page" — but it is held to the
 * same 80, because nothing about it is unusual.
 *
 * <strong>`/admin` is measured and reported but not gated on performance</strong>
 * (`performance: null`). It is behind authentication, and its largest paint is the heading
 * of whichever answer the server gives — dashboard, 403, or sign-in card — which cannot be
 * drawn until the role is known. Painting something sooner would mean guessing at the
 * answer, and guessing wrong would flash a dashboard at someone who is not an admin. The
 * score lands around 74–78 for that reason; its CLS, accessibility and best-practices
 * figures are gated exactly like every other route.
 *
 * This is the only route exempt from a performance floor, and the exemption is this
 * comment rather than a lowered number, so nobody has to guess later whether 78 was
 * intended or merely tolerated.
 */
const ROUTES = [
  { path: "/", name: "landing", performance: 90 },
  { path: "/privacy", name: "privacy", performance: 90 },
  { path: "/biomarkers/ldl-cholesterol", name: "biomarker", performance: 90 },
  { path: "/reports", name: "reports", performance: 80 },
  { path: "/admin", name: "admin", performance: null },
];

const ACCESSIBILITY = 100;
const BEST_PRACTICES = 95;
const CLS = 0.1;

/**
 * Empty, and meant to stay that way.
 *
 * `/reports` was in here with a 0.168 cold-load shift. It has been diagnosed and fixed
 * (`docs/deploy-readiness.md` section 8), so the exception is gone rather than left behind
 * to quietly excuse a number nobody is looking at any more. Every route is now held to the
 * CLS target with no exceptions.
 */
const KNOWN_CLS_MISSES = new Set();

async function main() {
  const lighthouse = (await import("lighthouse")).default;
  const chromeLauncher = await import("chrome-launcher");

  const chrome = await chromeLauncher.launch({
    chromeFlags: ["--headless=new", "--no-sandbox", "--disable-gpu"],
  });

  await mkdir(OUT, { recursive: true });

  const rows = [];
  const failures = [];

  try {
    for (const route of ROUTES) {
      const result = await lighthouse(
        BASE + route.path,
        { port: chrome.port, output: "json", logLevel: "error" },
        { extends: "lighthouse:default", settings: { onlyCategories: [
          "performance",
          "accessibility",
          "best-practices",
        ] } },
      );

      const lhr = result.lhr;
      const score = (id) => Math.round((lhr.categories[id]?.score ?? 0) * 100);
      const cls = lhr.audits["cumulative-layout-shift"].numericValue;

      const row = {
        route: route.path,
        performance: score("performance"),
        accessibility: score("accessibility"),
        bestPractices: score("best-practices"),
        CLS: Number(cls.toFixed(3)),
        TBT: Math.round(lhr.audits["total-blocking-time"].numericValue),
        LCP: Math.round(lhr.audits["largest-contentful-paint"].numericValue),
      };
      rows.push(row);

      const check = (label, actual, wanted, ok) => {
        if (!ok) failures.push(`${route.path}: ${label} ${actual}, wanted ${wanted}`);
      };

      if (route.performance === null) {
        // Reported, never gated. Silence would be worse than a failure here: the number
        // still has to be visible, or a slide from 76 to 40 would go unremarked.
        console.log(
          `not gated on performance: ${route.path} scored ${row.performance} ` +
            `(LCP ${row.LCP} ms) — authentication-gated, see scripts/lighthouse.mjs`,
        );
      } else {
        check("performance", row.performance, `>= ${route.performance}`, row.performance >= route.performance);
      }
      check("accessibility", row.accessibility, `= ${ACCESSIBILITY}`, row.accessibility === ACCESSIBILITY);
      check("best practices", row.bestPractices, `>= ${BEST_PRACTICES}`, row.bestPractices >= BEST_PRACTICES);

      if (KNOWN_CLS_MISSES.has(route.name)) {
        if (row.CLS < CLS) {
          // Worth knowing: the known miss has gone, and the exception can go with it.
          console.log(`note: ${route.path} CLS is now ${row.CLS} — remove it from KNOWN_CLS_MISSES.`);
        } else {
          console.log(`known miss: ${route.path} CLS ${row.CLS} (see docs/deploy-readiness.md)`);
        }
      } else {
        check("CLS", row.CLS, `< ${CLS}`, row.CLS < CLS);
      }

      await writeFile(`${OUT}/${route.name}.json`, JSON.stringify(lhr));
    }
  } finally {
    await chrome.kill();
  }

  console.table(rows);

  if (failures.length > 0) {
    console.error("\nLighthouse targets missed (LLD D8):");
    for (const failure of failures) console.error("  - " + failure);
    process.exitCode = 1;
    return;
  }

  console.log("\nEvery Lighthouse target met.");
}

await main();
