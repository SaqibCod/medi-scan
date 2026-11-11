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
| H | `/dev/components` ships in the production build (`noindex` only) | decision below |

---

## 8. Found during Phase 7d, still open

**`/reports` has a cold-load layout shift of 0.168.** Stable and reproducible; three times
the 0.1 target. It is **pre-existing 7c code**, not introduced by this phase, and the cause
is not yet identified.

- **Reproduces** only with an empty HTTP cache, under mobile emulation (412×823, DPR 2.625,
  `isMobile`) with 4× CPU and slow-4G throttling. Lighthouse reports the same 0.1682 on every
  run. Warm-cache measurements show 0.0018, which is why it was invisible until this pass.
- **The shift:** everything from `section.ms-emptyreports` down moves 84 px at about 2 s.
- **Ruled out:** web fonts (blocking the `.woff2` files changes nothing), Google Identity
  Services (blocking `accounts.google.com` changes nothing), the waking banner (a slow health
  check does not reproduce it), and the Suspense fallback (reserving the header's height
  changed nothing on `/reports` and made `/admin` worse, so that change was reverted).
- **The gate knows about it:** `npm run lighthouse` lists it as a known miss and does not fail
  on it, so a *new* shift anywhere else still turns the build red. Remove it from
  `KNOWN_CLS_MISSES` once fixed.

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
4. **`/dev/components` in production** — keep it (it is `noindex` and genuinely useful) or
   exclude it from the production build?
5. **`/reports` layout shift** (section 8) — fix before deploying, or ship and fix after?
