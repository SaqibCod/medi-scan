# Deploy readiness

What has to be true before Phase 8, and what is true today. **Nothing has been deployed.**

Written at the end of Phase 7d (`docs/phase-7d-lld.md` section 7). Statuses are
**blocker** (Phase 8 cannot start), **decision** (needs an answer from the owner), or
**known limit** (accepted, but say it out loud in the README).

---

## 1. Biomarker pages — BLOCKER

All **21** pages in `client/content/biomarkers/` have `reviewedOn: null`.

Production chat serves only reviewed pages (Phase 5 C5), so on a production profile the RAG
index would be empty and every general question would answer "not in your report" — the app
would look broken rather than careful.

Nothing in the app can mark a page reviewed; it is a person's judgement written into the
frontmatter. **The owner reviews them.** Until then this blocks Phase 8.

| | |
|---|---|
| Pages | 21 |
| Reviewed | 0 |
| What "reviewed" means | a person has read the page against its listed sources and set `reviewedOn` |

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
six rows and borrowing a report date — both caught by eye, neither by a threshold. Whether to
add them as limits is a **decision** for the owner; thresholds are never edited to make a
score look better.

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
| E | Unit and date accuracy are not gated | `docs/evaluation.md` |
| F | Masking: two `NAME` leaks, no address rule, OpenNLP unmeasured | `docs/evaluation.md` |
| G | Phase 4 deviations D1–D6 lost their numbers with a working session | `docs/phase-4-lld.md` 15 |
| H | ~~`/dev/components` ships in production~~ **Closed.** It does not: the page calls `notFound()` when `NODE_ENV` is production, verified against the production build (the route returns 404). | `app/dev/components/page.tsx` |

---

## 8. Found during Phase 7d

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

Cold-load CLS now, every route: `/` 0.0018 · `/privacy` 0.0018 · biomarker 0.0018 ·
`/reports` 0.0018 · `/trends` 0.0000 · `/admin` 0.0018 · `/account` 0.0000.

**Visual sweep: the helix oversizes every card it decorates.** Recorded, not changed.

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

**`account.test.tsx` failed once and has not failed since.** One failure of
"shows the profile, the counts, and what is kept" in a full run on 2026-11-11; it has passed
every run since, alone and in the suite. Recorded rather than closed. If it returns, the
suspicion is cross-file interference rather than the component.

**The NVDA walkthrough has not been run** — `docs/accessibility.md` §3.2. Eleven rows, a
person and a screen reader. Not a Phase 8 blocker, but accessibility is not finished until it
is done, and the document says so.

---

## 9. Decisions needed before Phase 8

1. **Biomarker page review** (section 1). The blocker.
2. **Indexing policy.** The root layout sets `robots: { index: false }` for the whole site —
   "a demo built for synthetic data has no business ranking for medical queries" — while
   `plan.md` 4.7 describes the biomarker pages as an SEO surface and `robots.ts` allows `/`
   and emits a sitemap. Both cannot be true. Nothing was changed in 7d.
3. **Gate unit and date accuracy?** (section 4.)
4. **`/reports` layout shift** — **fixed in 7d**, see section 8. No decision needed.
