# Phase 7d: Admin dashboard, accessibility, performance, polish (low-level design)

Mostly frontend, plus one small backend addition. Branch: `feat/phase-7d-admin-polish`, created from `dev`.

This is the last build phase before deployment (Phase 8). It adds:
1. The **admin dashboard** (`/admin`), from `admin-dashboard--01` and `--02`.
2. Two **new stats groups** in the admin API (chat, and OCR low-confidence values), so the counters added in Phases 4 and 5 become visible. This is the only backend change.
3. A **whole-app accessibility pass**.
4. A **performance pass**.
5. **Polish and leftovers** from earlier phases, plus a **pre-deploy readiness list** for Phase 8.

**Overall order (unchanged):** 7a → 7b → Phase 4 → Phase 5 → 7c → **7d** → Phase 8 (deploy).

**References**
- `docs/api-contract.md` 6 (admin stats), 8, 9.
- `docs/phase-6b-lld.md` 7 (how the stats are computed).
- `docs/phase-4-lld.md` 8 and `docs/phase-5-lld.md` 4 (the new `daily_stats` columns).
- `docs/ui/screens/admin-dashboard--01` (desktop) and `--02` (phone), and `system-screens--04` (403).
- `docs/phase-7c-lld.md` (auth state, header).

---

## 1. Decisions (already made, confirm at the approval point)

| # | Decision | Reason |
|---|---|---|
| D1 | **Admin link:** for `role: ADMIN` only, the header shows an "Admin" tag next to the wordmark on `/admin` (mockup), and an "Admin" link in the nav and phone menu elsewhere. Others never see it. | Mockup, and least surprise. |
| D2 | **Access:** a guest on `/admin` sees the not-signed-in card (same component as Account and Trends) with admin wording. A signed-in non-admin sees the 7a "403 Admins only" screen. The page never relies on hiding alone. The API enforces it (6a). | Defence in depth. |
| D3 | **New API fields (compatible addition):** `chat: { answers, cacheHits, declined, notInContext, numberStops }` and `ocrLowConfidenceValues`, both summed over the range, plus the same per day in `days[]`. Added to contract 6 and 9.1 first. | The counters exist but no one can see them. Adding fields is compatible (contract 9.2). |
| D4 | **Dashboard additions beyond the mockup:** one "Chat" card and one "OCR" line, styled like the existing cards. Everything else follows the mockup exactly. | Shows the new safety numbers (guard stops, declines, low-confidence values) without redesigning. |
| D5 | **Range tabs** 7, 14, 30 and 90 days (`?days=` in the URL). Data refreshes every 60 s while the tab is visible. "Updated {n} s ago" ticks. The clock `IconButton` ("Refresh now") refetches. | Mockup. |
| D6 | **Charts with Recharts**, colours from tokens. Every chart has the "Daily numbers as a table" disclosure as its accessible alternative (mockup). | Same rule as Trends. |
| D7 | **Accessibility target:** WCAG 2.2 AA on every page, checked by axe (automated) and a written keyboard and screen-reader walkthrough (manual). | A portfolio health app should meet it. |
| D8 | **Performance targets** on the production build, on a throttled mobile profile in Lighthouse: Performance ≥ 90 on `/`, `/privacy` and a biomarker page; ≥ 80 on a report page; Accessibility 100; Best Practices ≥ 95; no layout shift (CLS < 0.1) anywhere. Measured locally. Vercel numbers come in Phase 8. | Concrete and achievable with dynamic rendering. |

---

## 2. Backend: new stats fields (D3)

- **`AdminStatsService` / `AdminStatsQuery`:** read the five `chat_*` columns and `ocr_low_confidence_values` from `daily_stats`, summed over the range and per day. Zero-fill as before (6b).
- **Response** (added fields only):

  ```json
  {
    "days": [ { "date": "…", "...": 0, "chatAnswers": 12, "chatCacheHits": 3, "chatDeclined": 1, "chatNotInContext": 2, "chatNumberStops": 0, "ocrLowConfidenceValues": 4 } ],
    "chat": { "answers": 140, "cacheHits": 31, "declined": 9, "notInContext": 14, "numberStops": 1 },
    "ocrLowConfidenceValues": 22
  }
  ```

- **Contract first:** update `docs/api-contract.md` 6 and 9.1, add a changelog entry and bump the minor version, and update `client/lib/api-types.ts` in the same commit.
- **Tests:** extend the 6b admin tests. Sums, zero-fill, the per-day fields, the privacy guard test (no id or name fields), and the contract field-by-field test.
- No other backend change in this phase.

---

## 3. Admin dashboard (`/admin`)

Match `admin-dashboard--01` (desktop) and `--02` (phone), both themes.

**Header:**
- Eyebrow "Admin". Headline "Usage dashboard. / Counts only, no report contents."
- Range tabs (D5), the refresh button, and the line "{from} – {to} · UTC · updated {n} s ago".

**Top cards:**
1. **AI calls today:**
   - "{today.llmCalls} of {dailyLlmCap} daily cap"
   - a progress bar, and "{pct}% used · resets at midnight UTC, in {countdown}"
   - "Today" is the last item in `days[]`, which is today in UTC. The bar uses the warning colour from 80%.
2. **Reports created:** the sum of `reportsCreated`, and "{failed} failed ({pct}%) in this range".
3. **Users:** `users.total`, and "{activeLast7Days} active in the last 7 days".
4. **Reports stored now:** `activeReports.guest + user`, and "{guest} guest · {user} signed-in".
5. **Rate-limited requests:** the sum, and "{maskingConflicts} masking conflicts in this range".
6. **Chat (D4):**
   - "{answers} answers", and "{cacheHits} from cache · {declined} declined · {notInContext} not covered"
   - the number-guard stops shown in the warning colour when greater than 0: "{numberStops} stopped by the number guard"

**Charts:**
- **AI calls per day:** bars, with a dashed "Daily cap {n}" line.
- **Reports per day:** stacked "Finished" and "Failed" bars, where finished = created − failed.

**Lists:**
- **Failed reports by reason:** each code with the short description from `lib/copy.ts`, a proportional bar, and the count. "{total} total". Codes sorted by count.
- **Average processing time:** "by source", each source present with a bar and "{s} s" (one decimal).
  - `IMAGE` shows as "Photo" when present. When it's absent, show the mockup note "Photo uploads have no data in this range. They appear once there's at least one processed photo."
  - **OCR line (D4):** "{ocrLowConfidenceValues} values marked unclear after OCR in this range".

**Daily numbers as a table:**
- a disclosure (closed by default, "{n} rows")
- one row per day, with every per-day field including the new ones, newest first
- this is the accessible alternative for both charts

**Footer:** "This page shows totals only. It never shows report contents, report IDs or user names. All dates are UTC."

**States:**
- loading skeletons in the card shapes
- an inline error with retry
- `FORBIDDEN` shows the 403 screen
- auth handled by 7c (refresh once, then the not-signed-in state)

**Formatting:** thousands separators, percentages with one decimal, dates in UTC (never the browser's time zone, the opposite of user-facing pages), numbers in the mono `data` style where the mockup uses mono.

**Phone (`--02`):** cards stack, charts get full width with fewer x labels, and the table scrolls horizontally inside its card, with no page scroll.

---

## 4. Accessibility pass (D7)

**Automated:**
- axe on every route, in both themes, at 1440 and 390 px
- every state worth testing: guest and signed-in, empty and full, done, failed and processing report, chat open, dialogs open, banners shown
- **zero violations of any impact level**, or each one listed with a reason

**Manual walkthrough** (written up in `docs/accessibility.md`):
1. **Keyboard only:** every flow (upload, sample, results filter, chat, delete, sign-in, My reports, Trends, Account, Admin) with a visible focus, a logical order, no traps, Esc closing dialogs and sheets, and focus returned.
2. **Screen reader** (VoiceOver or NVDA, whichever I have; ask me):
   - landmarks and headings make sense
   - live regions announce status changes once, and the chat stream doesn't flood
   - charts point to their tables
   - flags are read with their word
3. **Zoom 200%** and **text-only zoom:** no lost content, no overlap.
4. **Reduced motion:** every animation is off.
5. **Contrast:** any new token pair is checked in both themes.
6. **Touch targets:** 44 px everywhere, including pagination, chips and table row actions.
7. **Forms:** every input has a label, errors are tied to fields with `aria-describedby`, and the consent checkbox is required and clearly labelled.
8. **Page titles** are unique and meaningful on every route.

**Fixes:** fix what's found. List anything not fixed, with the reason.

---

## 5. Performance pass (D8)

- **Measure first:** Lighthouse (mobile, throttled) and the Next.js build output (route sizes, first-load JS).
- **Likely work** (only where measurement shows a need):
  - **Code splitting:**
    - load Recharts only on `/trends` and `/admin` (dynamic import)
    - load `react-markdown` only on biomarker pages and in chat
    - load the GIS script only when needed (7c already loads it lazily)
  - **Helix:** cap the dot count on phones, and check it doesn't block the main thread (it's client-only).
  - **Fonts:** only the weights used.
  - **Images:** none expected. Check that nothing large is bundled.
  - **Caching:** markdown content is cached in memory (7b). `GET /api/samples` is cached by the client (contract).
  - **No layout shift:** reserve space for the header slot, banners and charts.
- **Report** before-and-after numbers per page. Don't trade away CSP, privacy or accessibility for speed.

---

## 6. Polish and leftovers

1. **Visual consistency sweep:** go through every route against `docs/ui/screens/` and the design-system rules. Fix spacing, type and copy drift, and update the "open" items from the 7a, 7b and 7c visual reviews.
2. **Leftovers from earlier phases:** I'll give you the list from the 7b, Phase 4, Phase 5 and 7c final reports at step 0. Fix the small ones. List the rest.
3. **Empty, loading and error states:** every data view has all three, and they match the design system.
4. **404 and metadata:** every route has a title and description. Report, account, admin and `/dev/*` pages are `noindex`. The sitemap is correct.
5. **Copy check:** no leftover "coming soon" text where the feature now exists. Every flag (`FEATURE_OCR`, `FEATURE_SIGNIN`) is on, and the dead code paths for "off" are removed if no longer needed. Ask me before removing a flag.
6. **Console:** no warnings or errors in the production build on any route.

---

## 7. Pre-deploy readiness list (for Phase 8)

Write `docs/deploy-readiness.md`. **Don't deploy anything.** It lists, with a status for each:
1. **Biomarker pages:** every page with `reviewedOn: null`. Production chat uses only reviewed pages (Phase 5 C5), so this is a blocker. I review them.
2. **Privacy page:** placeholders left (contact email, my name, the "last updated" date).
3. **Environment variables:** every variable the backend and frontend need in production, with which are secret. Names only, no values.
4. **Evaluation baselines:** the latest extraction, OCR and chat numbers, and whether each meets its approved thresholds.
5. **Security:**
   - the production CSP
   - CORS origin
   - Google console origins to add (the Vercel URL)
   - new production JWT keys
   - `ADMIN_GOOGLE_SUBS`
6. **Known limits** to state in the README: free-tier quotas, cold starts, the 6-month AWS credits, masking limits (addresses).
7. **Open decisions** for me before Phase 8.

---

## 8. Tests

**Backend:** section 2.

**Frontend unit:**
- **Admin data mapping:**
  - today's calls and cap percentage
  - sums and failure percentage
  - finished = created − failed
  - the failure list sort
  - the processing averages with `IMAGE` present or absent
  - the chat card text, with the number-stop warning only when greater than 0
  - UTC formatting (test with several `TZ` values)
- **Range tabs and URL state,** auto-refresh while visible, and the "updated" ticker.
- **Admin access:** guest, user (403) and admin.

**End-to-end** (production build, backend mocked):
- **Admin:**
  - an admin sees the dashboard and switches ranges
  - a user gets 403
  - a guest gets the sign-in card
  - the table disclosure works
  - phone layout with no horizontal page scroll
- **Accessibility:** the full axe matrix from section 4.
- **Lighthouse:** a script that runs Lighthouse CI (or the Lighthouse Node API) against the production build for the routes in D8, and fails under the targets. Use a dev dependency only if you can't do it otherwise, and ask first.
- **Screenshots** of the admin page (desktop and phone, both themes) for the visual review.

---

## 9. Docs to update (first, before code)

1. **`docs/api-contract.md`:** section 2 (D3).
2. **`docs/plan.md`:** section 14 shows 7d as current. The admin section mentions the chat and OCR numbers.
3. **`docs/dataflow.md` 8.2:** the new stats fields.
4. **New files:** `docs/accessibility.md` (written during the pass) and `docs/deploy-readiness.md` (section 7).
5. **`backend/CLAUDE.md`** (on disk only, never committed): nothing, unless the `stats` row needs a word.

---

## 10. Done checklist

1. Contract first. `./mvnw verify` and the client's `lint`, `typecheck`, `test`, `build` and `e2e` pass.
2. Admin dashboard matches the mockup (visual review), with the D4 additions.
3. axe: zero violations across the matrix, or every one explained. The manual walkthrough is written.
4. Lighthouse targets met, or every miss explained, with before-and-after numbers.
5. `docs/deploy-readiness.md` written. Nothing deployed.
6. No console errors. Storage, CSP and request-origin checks from 7c still pass.

---

## 11. Open items for the final report

- Admin screenshots and the visual review lists.
- Accessibility findings, fixed and not fixed.
- Lighthouse numbers before and after, per route.
- The leftovers fixed and the ones still open.
- The readiness list summary: what blocks Phase 8.