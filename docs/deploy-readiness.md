# Deploy readiness

What has to be true before anything goes live, and what is true today. **Nothing
has been deployed.**

Written at the end of Phase 7d (`docs/phase-7d-lld.md` section 7), and kept up to
date through Phase 8.

## How to read this

Four kinds of entry, kept apart on purpose — "done", "nobody has checked yet" and "we
decided not to" are three different things and a single list blurs them.

| | Meaning |
|---|---|
| **A. Done in 7d** | Built, measured and committed. Section 8. |
| **B. Outstanding manual verification** | Needs a person. Nothing is being claimed about it. Section 9. |
| **C. Deferred polish** | Was deferred; reviewed and resolved in section 10. |
| **D. Phase 8 prerequisites** | Must be true before deployment. Sections 1–7, and the decisions in 11. |

**Phase 7d is not complete.** Section 9 is why.

---

## Where Phase 8 stands

Phase 8 is split in two (`docs/plan.md` 11, `docs/phase-8-lld.md`):

- **Part A — preparing the repository.** The `prod` profile, the CI workflows,
  `deploy/`, the production env example, the README and the runbook, tested
  against a local production-like stack. No account, no server, no secret.
- **Part B — going live**, by following **`docs/deploy.md`**. That runbook is the
  authority on the order, the exact commands, the Neon compute-hour estimate, the
  costs to watch and the hardening checks to verify on the real box.

**Part B does not start until each of these is done, or accepted in writing.**
They do not block Part A.

| | Blocker | Status today |
|---|---|---|
| 1 | Biomarker pages reviewed, so production chat has an index | **Cleared — 21 of 21**, reviewed by Saqib on 2026-11-30. Section 1. |
| 2 | Privacy page has no placeholders | **Clear.** Confirm at deploy time that the date is still honest and the contact address is read. Section 2. |
| 3 | Evaluation baselines meet their approved limits | **Clear** — extraction, the OCR gate and chat all met theirs. Section 4. |
| 4 | README written | **Open — the README is stale, not missing.** It still describes Phase 1 and tells readers that uploading a report does not work yet. Rewritten in Part A. |

One blocker is about safety rather than tidiness: with no reviewed page, the
production RAG index is empty by design and every general question answers "not
in your report". Shipping chat in that state spends the Phase 5 safety design and
keeps none of its benefit.

---

## 1. Biomarker pages, and production chat — CLEARED 2026-11-30

All **21** pages in `client/content/biomarkers/` now carry `reviewedOn: 2026-11-30` and
`reviewer: Saqib` (verified by count, not assumed).

| | |
|---|---|
| Pages | 21 |
| Reviewed | **21** |
| Reviewed on / by | 2026-11-30, Saqib |
| What "reviewed" means | a person has read the page against its listed sources and set `reviewedOn` |

**Three tests asserted the unreviewed state and were rewritten with it, not around it.**
`biomarker-content.test.ts` now checks the *shape* of a recorded review (a parseable
`YYYY-MM-DD`, and a reviewer named whenever a date is present) and separately that every page
is reviewed, so an unreviewed page added later fails loudly instead of going silently missing
from the index. `BiomarkerPageLoaderTest` asserts the same from the backend. And
`ContentIndexerTest` no longer proves the `require-reviewed` gate by the real content being
unreviewed — it proves it against a fixture holding one reviewed and one unreviewed page, so
the gate keeps being testable now that the real answer has changed.

**What has not happened:** nothing has been embedded. The pages become eligible for indexing
the first time a server starts with `rag.require-reviewed` on, and that run spends embedding
calls against the daily cap. No index exists yet because nothing has been deployed.

Production chat serves only reviewed pages (Phase 5 C5), so on a production profile the RAG
index would be **empty** and every general question would answer "not in your report" — the
app would look broken rather than careful.

**Do not enable production RAG or chat against an unreviewed or empty index.** This is not a
performance preference; it is the difference between an assistant grounded in curated content
and one with nothing to be grounded in. The index being empty is the *safe* failure of the
Phase 5 design, and shipping chat in that state would spend the safety and keep none of the
benefit.

Nothing in the app can mark a page reviewed; it is a person's judgement written into the
frontmatter, and it stayed `null` until the owner had read all 21 against their listed
sources. That happened on 2026-11-30, which is what cleared this.

---

## 2. Privacy page

No placeholders remain: the contact, the name and "Last updated 26 October 2026" are real,
and `privacy.test.tsx` fails if a `[PLACEHOLDER]` comes back. **Confirm the date** is still
honest at deploy time, and that the contact address is one that is actually read.

---

## 3. Environment variables

Names only. Secrets are marked; none of their values belong in the repo.

**Backend**

| Variable | Secret | Note |
|---|---|---|
| `DATABASE_URL`, `DATABASE_USER`, `DATABASE_PASSWORD` | yes | Neon, with pgvector |
| `GEMINI_API_KEY` | yes | |
| `MEDISCAN_LLM_MODEL` | no | defaults to `gemini-3.6-flash` — see `docs/evaluation.md` |
| `GEMINI_CHAT_MODEL`, `EMBEDDING_MODEL`, `EMBEDDING_DIMENSIONS` | no | changing the embedding model needs a migration and a re-index |
| `LLM_DAILY_CAP` | no | the figure the admin dashboard shows against |
| `JWT_SIGNING_KEYS`, `JWT_CURRENT_KID` | yes | **new keys for production**, never the development ones |
| `GOOGLE_CLIENT_ID` | no | must match the client's |
| `ADMIN_GOOGLE_SUBS` | yes-ish | the only way to grant admin; not a credential, but not public either |
| `CORS_ALLOWED_ORIGINS` | no | the Vercel URL |
| `UPLOAD_DIR`, `OCR_*` | no | `tesseract` must be on the image's PATH |

**Frontend**

| Variable | Note |
|---|---|
| `NEXT_PUBLIC_API_URL` | the EC2 host behind Caddy |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | same client as the backend |
| `NEXT_PUBLIC_SITE_URL` | **currently unset, so `sitemap.xml` is empty** — the build says so on every run |
| `NEXT_PUBLIC_FEATURE_OCR`, `NEXT_PUBLIC_FEATURE_SIGNIN` | both on; `FEATURE_OCR` is the kill switch if an image ships without `tesseract` |

---

## 4. Evaluation baselines

| Eval | Latest | Threshold | Status |
|---|---|---|---|
| Extraction (31 text cases) | 0 dangerous flag errors, 0 invented numbers, 100% row recall/precision | gated in `eval/thresholds.json` | **meets** (2026-11-06, `gemini-3.6-flash`) |
| OCR gate (10 photo cases) | 0 dangerous flag errors, 2 known `NAME` leaks, 10/10 cases | LLD 10.4 | **meets** (2026-11-06) |
| Chat (40 questions) | 0 invented numbers, 0 flag contradictions, 40/40 `finishReason` | — | **meets** (2026-11-05, `gemini-3.6-flash`) |

**Unit and date accuracy are measured but not gated** (`docs/evaluation.md`, "What this says
about the gate"). The first `gemini-3.6-flash` run passed while returning `":"` as a unit on
six rows and borrowing a report date — both caught by eye, neither by a threshold.

**Decided in 7d: they stay measured, not gated.** No limit was pre-registered for either in
Phase 3 LLD section 7, and inventing one now from the run that exposed the problem is what
decision E9 exists to prevent. Set a goal on its merits before the next evaluation, write it
into LLD section 7, then add it to `eval/thresholds.json` — target first, measurement
second.

---

## 5. Security

| Item | Status |
|---|---|
| Production CSP | the strict policy in `next.config.ts` is what e2e runs against; only `accounts.google.com` is allowed |
| CORS origin | set `CORS_ALLOWED_ORIGINS` to the Vercel URL; the wildcard must not survive |
| Google console | add the Vercel origin to Authorised JavaScript origins, or sign-in fails silently in production |
| JWT keys | generate new ones; never reuse a development key |
| `ADMIN_GOOGLE_SUBS` | set to the owner's Google `sub`; it is the only route to the dashboard |
| Storage, request-origin and console checks | `e2e/security.spec.ts` passes against the production build |

---

## 6. Known limits — say these in the README

- **Masking.** Two `NAME` leaks survive: an unlabelled name in prose, and one after
  "Reviewed by". The OpenNLP person rule that would catch them is off by default and has
  never been measured for over-masking. **No address rule at all** (decision E6).
- **OCR, uneven lighting.** Tesseract's global binarisation loses the darker half of an
  unevenly lit page — 6 of 10 tuning cases unreadable at a 70% brightness ramp. The fix is
  adaptive thresholding, which is a pipeline change and a re-sweep. `docs/phase-4-findings.md`
  item 2.
- **OCR confidence threshold 80, not 90.** 90 drives dangerous candidates to zero on every
  variant and 80 does not; 80 was chosen for a fifth of the unclear-rate cost, and that is
  recorded as accepted risk rather than a clean result.
- **`tessdata_best` never measured.** Not installed; LLD 10.3 lists it as a variable to sweep.
- **OCR time per page is unmeasured on the production box.** 0.7–1.3 s locally; the 2-CPU,
  2 GB container figure is the one that matters against the 150 s per-report budget, and it
  can only be taken on the real thing. **Phase 8 should measure it first.**
- **Free-tier quotas and cold starts.** The Gemini free tier is ~20 requests a day, which is
  why a full chat evaluation is a multi-day exercise there. EC2 and Neon both sleep; the
  first request after a sleep is slow, which is what the "waking up" banner is for.
- **Six months of AWS credits**, then the box costs money.
- **Everything measured is synthetic.** 31 invented reports are not a claim about real lab
  paperwork.

---

## 7. Open items carried from earlier phases

| | Item | Where |
|---|---|---|
| A | Adaptive thresholding for unevenly lit photos | `docs/phase-4-findings.md` 2 |
| B | OCR gate needs ~20 model calls against a ~20/day free tier | `docs/phase-4-findings.md` 5 |
| C | `tessdata_best` not installed or measured | `docs/phase-4-lld.md` 16 |
| D | OCR time per page on the 2 GB container | `docs/phase-4-lld.md` 16 |
| E | Unit and date accuracy are not gated — **decided in 7d: they stay measured-not-gated; set a target before the next evaluation, not after it** | `docs/evaluation.md` |
| F | Masking: two `NAME` leaks, no address rule, OpenNLP unmeasured | `docs/evaluation.md` |
| G | Phase 4 deviations D1–D6 lost their numbers with a working session | `docs/phase-4-lld.md` 15 |
| H | ~~`/dev/components` ships in production~~ **Closed.** It does not: the page calls `notFound()` when `NODE_ENV` is production, verified against the production build (the route returns 404). | `app/dev/components/page.tsx` |
| I | **`/reports` cold-load CLS 0.0959 against the real backend** — reproduces only there, not under a stub; carried into Phase 8 to diagnose and fix | section 8 |

---

## 8. A — Done in Phase 7d

### Verified against the real backend and a real database

Not a mock and not the stub: Spring Boot against the Docker Postgres, with known rows
written into `daily_stats`, `llm_usage`, `daily_failure` and `daily_processing`, then read
back through `GET /api/admin/stats?days=3`.

| Check | Result |
|---|---|
| Per-day figures | every field matched the seeded row, all three days |
| Range sums | chat 25/8/2/3/3 and OCR 12 — each the sum of its column |
| Zero-fill | a day with no `llm_usage` row reported `llmCalls: 0`, not a gap |
| Range boundary | a row 9 days back was **excluded** from a 3-day range |
| `failuresByCode` | `UNREADABLE` 6 (4+2), `NO_RESULTS_FOUND` 3 — summed across days |
| `avgProcessingMsBySource` | PDF 6200 (12400÷2), TEXT 4100 — averaged, not summed |
| Privacy | response carried numbers, dates and enum-keyed maps only |

And the authorization matrix, through the real security chain:

| Caller | Status | `code` |
|---|---|---|
| `ADMIN` token | 200 | — |
| `USER` token | **403** | `FORBIDDEN` |
| No credential | **401** | `AUTH_REQUIRED` |
| Malformed token | **401** | `TOKEN_INVALID` |
| `days=0`, `days=91` | **400** | `VALIDATION_ERROR` |

### And in a real browser, signed in as a real admin

2026-11-14, Chrome against the dev server and the same backend, signed in with a Google
account whose `sub` is in `ADMIN_GOOGLE_SUBS`. Every figure on the page was computed from
the database first and then compared with what rendered:

| Card | Database | Page |
|---|---|---|
| AI calls today | 10 of 500 | **10 of 500 · 2% used** |
| Reports created | 192, 15 failed | **192 · "15 failed (7.8%)"** |
| Users | 3, 2 active | **3 · "2 active in the last 7 days"** |
| Reports stored now | 0 guest, 2 user | **2 · "0 guest · 2 signed-in"** |
| Rate-limited | 24, 13 conflicts | **24 · "13 masking conflicts"** |
| Chat | 126 / 17 / 11 / 12 | **126 answers · "17 from cache · 11 declined · 12 not covered"** |
| Guard stops | 12 | **"12 stopped by the number guard"**, with the warning dot |
| OCR unclear | 33 | **"33 values marked unclear after OCR in this range"** |
| Failures | `UNREADABLE` 6, `NO_RESULTS_FOUND` 3 | both, "9 total" |
| Processing | IMAGE, PDF, TEXT | **Photo 10.0 s**, PDF 6.2 s, Pasted text 4.1 s |

Also seen for the first time outside a fixture:

- **The `IMAGE` → "Photo" row with real data**, and the "no photo data" note correctly
  absent now that a photo has been processed.
- **The number-guard warning in its real state** — 12 stops, rendered as a dot beside
  full-strength ink, which is the light-theme contrast fix doing its job.
- **The table disclosure** opening to 14 rows × 14 columns, newest first, quiet days
  zero-filled, dates in UTC.
- **The "Admin" tag beside the wordmark** (D1) and the guest sign-in card (D2) before
  signing in.
- **Console: zero application errors** — only React DevTools notices, HMR, and a Google
  `GSI_LOGGER` FedCM migration warning.

**Not verified in the browser:** the 403 screen, which needs a second Google account that
is not an admin. The server's answer to a non-admin is verified above (`403 FORBIDDEN`), and
the screen itself is covered by e2e and a screenshot.

### The rest of the phase

**The `/reports` cold-load layout shift of 0.168 — found, diagnosed and fixed.**

It only reproduced with an **empty HTTP cache** under mobile emulation with CPU and network
throttling, which is why warm-cache runs showed 0.0018 and it stayed invisible until this
pass. Ruled out along the way: web fonts, Google Identity Services, the waking banner, and a
Suspense fallback (that attempt fixed nothing and made `/admin` worse, so it was reverted).

The cause, from a `ResizeObserver` over every element in the page:

| | header height | headline block | "New report" top | faint second line |
|---|---|---|---|---|
| 750 ms | 116 px | 184 px wide | 229 | `" "` |
| 1800 ms | **200 px** | **251 px wide** | **313** | `"Nothing here yet."` |

The header is `flex-wrap`. The headline's faint second line is a single space until auth
resolves; when the real subhead arrives the text block widens past the point where the
button still fits beside it, and the button drops to its own line — 84 px, moving everything
below. No child element grew; the *wrap decision* changed.

**The fix was to follow the mockups.** `my-reports-page--03` puts the button beside the
headline on a desktop and `--05` has no header button at all on a phone, with a full-width
one at the foot of the page. We had it in the header at every width. Matching the approved
design removes the re-wrap entirely: **0.1682 → 0.0018.**

**`/admin` was worse — 0.4433 — and is also fixed.** Two causes, both mine: the loading
skeleton stopped after the charts, so the lists, table and footer arrived at once; and the
*whole-dashboard* skeleton was being shown while auth was still resolving, so a visitor who
turned out not to be an admin watched 2486 px collapse into a 956 px sign-in card. The
skeleton now covers the whole dashboard, and while the role is unknown only a first screen
is reserved — the pattern `/account` already used, which is why that page always scored 0.
**0.4433 → 0.0018.**

Cold-load CLS after those fixes, **measured against a stub backend**: `/` 0.0018 ·
`/privacy` 0.0018 · biomarker 0.0018 · `/reports` 0.0018 · `/trends` 0.0000 · `/admin`
0.0018 · `/account` 0.0000.

> **That measurement does not hold against the real backend, and the figures above should
> not be quoted as if it did.** See section 10.

---

### Correction: the CLS figures were taken against a stub

Re-measured on 2026-11-14 against the real Spring Boot backend rather than the 40-line
stub, same cold-cache mobile profile:

| Route | Stub backend | **Real backend** |
|---|---|---|
| `/account` | 0.0000 | 0.0000 |
| `/trends` | 0.0000 | 0.0000 |
| `/reports` | 0.0018 | **0.0959** |
| `/admin` | 0.0018 | **0.4036** |

**The helix change was not the cause** — reverting it gave byte-identical numbers. The
difference is the backend: the stub answered `/actuator/health` and the auth endpoints
instantly, so the page resolved before it had painted anything worth shifting.

What the real backend produces on `/admin`, traced at 250 ms intervals:

| | |
|---|---|
| 500 ms | head skeleton present, document 1295 px |
| 2000 ms | **skeleton gone, card not yet rendered — document 823 px** |
| 2250 ms | waking banner (73 px) and sign-in card (490 px), document 1334 px |

So the page collapses to an empty `main` and then re-expands, and the "waking up the
server" banner lands on top of that. Two of the three recorded shifts are the collapse and
the re-expansion; the third is the banner.

### Diagnosed and fixed: the empty Suspense fallback

The cause is not the backend and not the helix. `app/admin/page.tsx` and
`app/trends/page.tsx` both carried `<Suspense fallback={null}>`. **That boundary is not
only used on the first render:** when the view swaps from its resolving placeholder to its
resolved content, something in the new subtree suspends, React shows the fallback — which
was *nothing* — and `main` collapses to its bare padding before springing back.

Traced at 120 ms intervals, cold cache, 412×823 at DPR 2.625, 4× CPU, slow 4G:

| Route | `main` height | Blank frames |
|---|---|---|
| `/admin` | 990 → **518** → 956 | 2 |
| `/trends` | 956 → **518** → 822 | 2 |
| `/reports` | 643, constant | 0 |
| `/account` | 980 → 773 | 0 |

518 px is the container's padding with no children at all. The markup during the window is
`<div class="mx-auto …"></div><!--$--><!--/$-->` — a resolved boundary holding nothing.

`/reports` has the same boundary but renders its content in the first paint, so its
suspension happens before anything is on screen. `/account` has no page-level boundary, so
React keeps the previous UI instead of falling back to one. Only the two routes that
combine `fallback={null}` with a post-paint state change blank.

**Two hypotheses tested and discarded.** The lazy `Helix` suspending (`next/dynamic` is "a
composite of `React.lazy()` and Suspense" per Next's own docs): adding `loading: () => null`
to give it its own boundary changed nothing, 0.3134 before and after. Pre-warming the helix
chunk halved it to 0.1500 but did not clear it. The mechanism is the empty fallback itself,
which is why the fix works whatever the child happens to be.

**The fix:** give each boundary the placeholder its view already uses while resolving.

| Route | CLS before | CLS after | Blank frames |
|---|---|---|---|
| `/admin` | **0.3134** | **0.0018** | 2 → **0** |
| `/trends` | 0.0000 | 0.0000 | 2 → **0** |

`/trends` did not move on CLS because it had none to lose: its content is short enough that
`min-h-dvh` keeps the footer pinned to the bottom of the viewport, so the collapse moved
nothing visible. The blank frames were real all the same, and the latent shift is removed —
a taller page or a shorter viewport would have scored it. No regressions: `/reports`,
`/account`, `/` and `/privacy` measured identically before and after.

---

### Test totals, reconciled

From a full run under the JSON reporter, which is the only output that accounts for every
test rather than summarising. **604 = 601 + 3, and nothing is unaccounted for.**

| | chromium | mobile | total |
|---|---|---|---|
| Discovered | 341 | 263 | **604** |
| Executed | 338 | 263 | **601** |
| Passed | 338 | 263 | **601** |
| Skipped | 3 | 0 | **3** |
| Failed | 0 | 0 | **0** |
| Flaky | 0 | 0 | **0** |

The three skipped are the phone-only chat tests in `report.spec.ts` (264, 284, 309), behind
`test.skip(viewport.width > 700)`. They are the complement of a viewport guard, not dead
tests: they run and pass on the `mobile` project, where that guard is false.

An earlier line-reporter run read "596 passed, 3 skipped", five short of 604. That figure
could not be reproduced and is superseded by the run above, which balances exactly. The
lesson kept: read counts from the JSON reporter, not from the tail of a buffered summary.

---

### Still open: `/reports` 0.0959 against the real backend — carried to Phase 8

The same real-backend run that produced `/admin` 0.4036 also gave **`/reports` 0.0959**,
just under the 0.1 target but ten times what it measures otherwise. Under the stub it reads
**0.0018**, and the Suspense fix above did not change it, because `/reports` renders its
content in the first paint and never blanks.

**The stub figure is not evidence that it is resolved.** It reproduces only with a real
backend, which was not available when the fix above was made. **Carried into Phase 8**: run
it against the real stack, reproduce, diagnose, and fix there.

---

## 9. B — Outstanding manual verification

**The NVDA screen-reader walkthrough is DEFERRED — 0 of 11 performed.** Not passed, not
failed: unrun. `docs/accessibility.md` §3.2 carries the eleven rows, each marked deferred —
landmarks, headings, the skip link, status announcements while a report processes, the chat
stream, flag words on result rows, chart alternatives, the admin table, dialogs, and an
upload error.

**This is what keeps Phase 7d open.** Everything automated passes — 204 axe runs with zero
violations at any impact level, and 14 keyboard, target-size, zoom and title checks — but no
machine can tell you what a screen reader actually says. Until a person runs it, the
screen-reader claims in `docs/accessibility.md` are about markup rather than about what is
heard, and that document says so where someone will read it.

It is **not** a Phase 8 blocker on its own; it is a Phase 7d completion condition.

**`account.test.tsx` failed once and has not been reproduced.** One failure of "shows the
profile, the counts, and what is kept" in a full run on 2026-11-11. It has passed every run
since — alone, repeated three times, and in the full suite. Documented rather than closed:
if it returns, investigate cross-file interference rather than dismissing it again.

---

## 10. C — Deferred polish, and what came of it

### The helix card art — reviewed and fixed

Was deferred; the review was done on 2026-11-14 and the change made. All four screens
rendered at 1440 and 390, before and after, against their mockups:

| Screen | Card before | Card after | Mockup |
|---|---|---|---|
| My reports, empty | 958 px | **428 px** | `my-reports-page--03`, ~425 px |
| Account, signed out | 958 px | **555 px** | `account-page--03`, ~557 px |
| Trends, signed out | 958 px | **428 px** | `trends-page--04` |
| Admin, signed out | 958 px | **428 px** | same component |

The art is `display: none` below 900 px, so **the phone layouts are untouched** — 319 / 619
/ 474 / 490 px before and after. The change is `<Helix width={400} height={330} />` in the
two art slots instead of the component's 560×860 default, which had been setting the card
height instead of fitting inside it.

Both desktop figures land within 3 px of their mockups, which is the review confirming the
change rather than the change being argued for.

`Helix` defaults to 560×860. Both `.ms-signincard__art` (`min-height: 260px`) and
`.ms-emptyreports__art` (`min-height: 220px`) are stretched by it, so the cards come out
**958 px tall against roughly 425 px in `my-reports-page--03`** — a little over twice the
designed height. Measured on `/reports` and `/admin`; it affects every screen that uses
either card:

| Screen | Mockup |
|---|---|
| My reports, empty | `my-reports-page--03`, `--06` |
| Account, signed out | `account-page--03` |
| Trends, signed out | `trends-page--04` |
| Admin, signed out | 7d, same component |

Proposed fix: give the two art slots an explicit size (around 400×330, which is what the
mockups show) rather than letting the component default decide. It is a shared component
across four approved screens, so it is raised here for a decision instead of being changed
during a sweep.

---

## 11. D — Decisions needed before Phase 8

**One left:**

1. **Biomarker page review, and whether production chat may be enabled** (section 1).
   The blocker. **Chat stays off until the index has reviewed content in it.**

Settled during 7d, recorded so they are not reopened by accident:

- **Indexing policy — decided: the site stays `noindex`.** The conflict was real: the root
  layout had set `robots: { index: false }` sitewide while `plan.md` 4.7 called the
  biomarker pages an SEO surface. The SEO framing goes, not the `noindex` — the pages exist
  to ground chat, and a demo built on synthetic data has no business ranking for medical
  queries. The `noindex` holds **at least until all 21 pages are reviewed and approved**;
  revisiting it is a separate decision for afterwards. `plan.md` 4.7 has been rewritten to
  say so and is no longer titled "SEO biomarker pages".
- **Unit and date accuracy — decided: measured, not gated, and no retroactive limit.**
  Adding a threshold now would mean choosing it from the run that exposed the problem,
  which is what decision E9 exists to prevent ("targets chosen after seeing results get
  gamed"). Phase 3 LLD section 7 pre-registered a first goal for eight metrics and **none
  for these two**, so there is no honest number to add today. Before the next evaluation:
  set a goal on its merits, write it into LLD section 7, and only then add it to
  `eval/thresholds.json`. Recorded in `docs/evaluation.md`.
- **Helix card sizing — reviewed and changed** (section 10).
- **`/reports` layout shift** — fixed (section 8).
- **`/dev/components` in production** — it does not ship; the page returns 404 there.
- **`/admin` performance gate** — `/admin` is measured and reported but not gated on its
  performance score, because its largest paint is the heading of whichever answer the
  server gives and that cannot be drawn before the role is known. Authorization-first
  rendering is kept; the threshold for the routes D8 does name is unchanged. Its CLS,
  accessibility and best-practices scores are gated like every other route.
