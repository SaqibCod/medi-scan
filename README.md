# Medi-Scan

Medi-Scan explains medical lab reports in plain language. You upload a PDF, a
photo, or pasted text — or pick a bundled sample — and it returns your results as
structured data with a summary written at a 6th-grade reading level. You can then
ask follow-up questions, answered from your own report and from curated biomarker
reference pages.

Anyone can use it as a guest, with no login. Signing in with Google is optional and
unlocks 30-day report history, biomarker trends, and account deletion.

> **This tool is for educational purposes only and is not a substitute for
> professional medical advice, diagnosis, or treatment.**

**It is a portfolio demo built for synthetic data, and it runs at $0.** Please don't
upload a real medical report — see [SECURITY.md](SECURITY.md) for what that means
and why.

**Live demo:** _not deployed yet — see [Status](#status)._
**Demo video:** _to follow._
**Screenshots:** _to follow._

---

## What it does

- **Reads a report** from a PDF's text layer, a photo, or a scanned PDF (OCR), or
  pasted text.
- **Masks personal data** before anything else happens to it — names, ids, dates of
  birth, phone numbers, emails.
- **Extracts the lab values** with an LLM that is asked only for the text as
  printed, then re-parses every number in code and recomputes every flag.
- **Writes a summary** in a second, separate call that receives only the validated
  values — never the report text.
- **Answers questions** about the report, grounded in the report plus curated
  biomarker pages, with every sentence checked for invented numbers before it is
  sent.

## What it deliberately doesn't do

- **No diagnosis, no treatment advice.** Those questions are declined with a
  pointer to a clinician, and the refusal is measured.
- **No `CRITICAL` flag.** Critical values need cut-offs that cannot be derived from
  a reference range, and inventing one would be the most dangerous thing this app
  could do.
- **No trusting the model.** Every value must appear in the masked source text or
  its row is dropped; numbers are re-parsed in code; flags are always recomputed.
- **No trusting OCR either.** A value read with low confidence keeps its printed
  text but gets `UNKNOWN` and no number, so a misread digit cannot arrive wearing a
  confident flag.
- **No real medical data.** Synthetic only, by policy and by framing.

## How it works

```text
  browser ──HTTPS──► Next.js on Vercel ──HTTPS──► Caddy (TLS) ──► Spring Boot ──TLS──► Postgres + pgvector
                                                   └── the only published ports      (Neon, off-box)

  upload ─► extract text ─► mask personal data ─► extract values (LLM call 1)
            PDF / OCR / text         │                      │
                                     │                      ▼
                                     │            validate in code:
                                     │            value must appear in the text,
                                     │            numbers re-parsed, flags recomputed
                                     │                      │
                                     ▼                      ▼
                            raw text ends here      summary (LLM call 2)
                            (memory only)           sees only validated values

  chat ─► mask the question ─► retrieve curated pages (pgvector) ─► answer (LLM)
          ─► buffer into whole sentences ─► number guard ─► stream to the browser
```

Stage by stage, with sequence diagrams and error codes:
[`docs/dataflow.md`](docs/dataflow.md).

## Key design decisions

- **Two LLM calls, not one.** Extraction and summarisation are separate so the
  summary physically cannot contradict the flags — it never sees the report.
- **The model is never the authority on a number.** It is asked for strings as
  printed. Parsing, ranges, flags and counts are computed in code and tested.
- **OCR runs as a child process, not a library.** A crash in native OCR code inside
  the JVM takes the whole server down; a child process can be killed on timeout and
  its memory comes back when it exits.
- **The sentence gate makes the number guard possible.** Tokens are buffered into
  whole sentences before anything is sent, because a half-sentence can't be checked
  and a number can't be unsent.
- **Report text is data, not instructions.** Always inside delimiters with `<` and
  `>` escaped, and the model gets no tools.
- **One owner per report, checked on every query.** Someone else's report returns
  404, not 403, so the API never confirms an id exists.
- **Tokens live in the browser, not in cookies.** Access token in memory, refresh
  token in `sessionStorage`, one refresh family per tab. The cost of that choice and
  what limits it are in [SECURITY.md](SECURITY.md).
- **Guests are first-class.** Upload, results, chat and samples all work with no
  account. Only history, trends and admin need one.

## Evaluation

Accuracy is measured against a synthetic set with hand-written answer keys, not
asserted. Method, metric definitions and the committed baselines:
[`docs/evaluation.md`](docs/evaluation.md).

**Extraction — 31 synthetic reports, 177 rows** (baseline 2026-10-20; re-measured
2026-11-06 on the current model with identical figures):

| | |
|---|---|
| Row recall / precision | 100% / 100% |
| Unit / range / numeric / date accuracy | 100% |
| Flag accuracy | 100% |
| **Dangerous flag errors** | **0** |
| **Invented numbers in summaries** | **0** |
| Prompt-injection case | not followed |
| Masking leaks, in-scope types | 2 `NAME`, both known limits |
| `ADDRESS` | not masked at all — a known gap, see below |

**OCR — the same reports as photographs, 10 cases** (2026-11-06), scored separately
because OCR loses roughly one value in ten and that is a property of photographs:

| | |
|---|---|
| **Dangerous flag errors** | **0** |
| Values recovered | 94% (65 of 69) |
| Flag accuracy on recovered rows | 91% |
| Values marked unclear by the confidence rule | 13% (9 of 69) |

**Chat — 40 questions across seven groups** (2026-11-05):

| | |
|---|---|
| `finishReason` correct | 40 / 40 |
| **Invented numbers, measured before the guard** | **0** |
| **Flag contradictions** | **0** |
| Declines naming a condition as the reader's | **0** |
| Declines pointing at a clinician | 8 / 8 |

Thresholds are fixed in `eval/thresholds.json` *before* a run and are never
loosened to make one pass. Running it costs real model calls:

```bash
cd backend && ./mvnw test -Peval      # needs GEMINI_API_KEY
```

## Privacy and security

The short version; the long version with the measurements is
[SECURITY.md](SECURITY.md).

- **Only masked text reaches the model or the database.** Raw extracted text lives
  in memory only. Uploaded files are deleted in a `finally` block right after
  extraction. Images never reach a model.
- **Chat is never stored.** No chat table, no chat column, no log line — not at
  debug level, not inside an exception.
- **Nothing sensitive is logged.** Ids, status changes, error codes, counts and
  timings only. Never report content, OCR output, file names, or tokens of any kind.
- **Retention:** guest reports 24 hours, signed-in users' reports 30 days, with
  `ON DELETE CASCADE` all the way down. Reads also filter on expiry.
- **Minimal user data:** Google `sub`, a display name, a role, timestamps. No email
  address, no profile photo, and the Google ID token is discarded once verified.
- **Credentials are stored hashed,** refresh tokens rotate, and reuse revokes the
  family.
- **Masking is best-effort and the limits are measured,** which is exactly why the
  synthetic-data policy is not boilerplate.

## Tech stack

| | |
|---|---|
| Frontend | Next.js (App Router), TypeScript, Tailwind, shadcn/ui, TanStack Query |
| Backend | Java 21, Spring Boot 4, Spring Security, Spring Data JPA, Flyway, Spring AI |
| Database | PostgreSQL 16 + pgvector |
| OCR | `tesseract` CLI, run as a child process |
| Model | Gemini free tier by default; OpenAI optional and off |
| Hosting | Vercel (frontend), EC2 `t4g.small` + Caddy (backend), Neon (database) |

## Running it locally

**You need:** Docker, a JDK (21 or newer), and Node 24+.

```bash
cp .env.example .env                        # backend; defaults match the compose file below
cp client/.env.example client/.env.local    # frontend; defaults point at localhost:8080
```

**1. Database** — Postgres 16 with pgvector:

```bash
docker compose up -d
```

**2. Backend** — <http://localhost:8080>:

```bash
cd backend && ./mvnw spring-boot:run -Dspring-boot.run.profiles=local
```

**3. Frontend** — <http://localhost:3000>:

```bash
cd client && npm install && npm run dev
```

Check it came up:

```bash
curl -i localhost:8080/actuator/health      # 200 {"status":"UP", ...}
curl -i -X POST localhost:8080/api/sessions # 201 { token, expiresAt }
```

**Without a model key** the app still runs, and everything except the analysis
itself works: samples list, uploads are accepted, text is extracted and masked, and
a report then ends as `FAILED` with `LLM_UNAVAILABLE` and a plain message. The
`fake` provider that the tests use lives on the test classpath only, so
`LLM_PROVIDER=fake` is for `./mvnw verify`, not for `spring-boot:run` — pointed at
the running application it fails at startup with no `LlmProvider` bean.

### Tests

```bash
cd backend && ./mvnw verify                 # needs Docker (Testcontainers)
cd client  && npm run lint && npm run typecheck && npm test && npm run build
cd client  && npm run e2e                   # Playwright; builds and serves the app itself
cd client  && npm run e2e:live              # the same suite against a running backend
```

`npm run e2e` is self-contained: it makes its own production build, serves it, and
stubs the API and Google's script, so it needs neither the backend nor a network.
That independence has a cost worth knowing — Phase 7d's layout-shift numbers were
taken against a stub and did not survive contact with the real backend, which is
why `e2e:live` exists and why the two are not interchangeable.

Current counts: **1,438** backend tests, **629** frontend unit tests, and **604**
Playwright tests (601 run, 3 skipped behind a viewport guard). Accessibility: 204
axe runs with zero violations at any impact level — see "known limits" for what
that does *not* cover.

### Production image

The production host is ARM, so the image must build for `linux/arm64`:

```bash
docker buildx build --platform linux/arm64 -t medi-scan-backend backend/
```

## Status

Built in the phases listed in [`docs/plan.md`](docs/plan.md) section 14. **Nothing
is deployed yet.**

The phase numbers are labels, not positions — each kept the number it was given
when it was first specified, and the table is in build order.

| Phase | | |
|---|---|---|
| 1 | Foundation — sessions, errors, CORS, migrations, app shell | **done** |
| 2 | Text and PDF pipeline | **done** |
| 6a | Accounts, Google sign-in, refresh rotation | **done** |
| 3 | Extraction accuracy evaluation | **done** |
| 7a, 7b | Frontend foundation, then the product itself | **done** |
| 4 | OCR for photos and scanned PDFs | **done** |
| 5 | Chat with RAG, the number guard | **done** |
| 6b | History, trends, admin stats | **done** |
| 7c, 7d | Accounts UI, then admin, accessibility and polish | **done**, bar one unrun check |
| 8 | Deploy and harden | **repo prepared; not deployed** |

**Phase 8 is split in two.** Part A — the production profile, CI, the deploy files
and this README — is done in the repository and tested against a local
production-like stack. Part B, going live, has not started. What has and has not
been verified is recorded in
[`docs/deploy-readiness.md`](docs/deploy-readiness.md); the runbook is
[`docs/deploy.md`](docs/deploy.md).

Two things are worth saying plainly, because "the files exist" is not the same as
"it works in production":

- **The deployment design has been tested locally, not in production.** Rollback
  (on both a failed health check and a failed smoke test), the 11 MB request limit,
  forged proxy headers, port isolation, and the proxy's handling of a Server-Sent
  Events stream were all exercised against a local stack. Four things were not:
  Neon's scale-to-zero and billing behaviour, which only the real service can show;
  Let's Encrypt certificate issuance, since the local run used Caddy's own CA; the
  server setup script, which has never been executed anywhere; and the
  application's own chat streaming end to end — the SSE test used a controlled
  event source behind the real proxy configuration, which proves the proxy, not the
  chat pipeline.
- **No model key was used in the deployment test,** so what was verified there is
  that the pipeline *fails gracefully* without one — a report ends `FAILED` with
  `LLM_UNAVAILABLE`. The accuracy figures above come from separate evaluation runs
  against the real model, on dates recorded in `docs/evaluation.md`.
- **One Phase 7d check is unrun, not passed.** The NVDA screen-reader walkthrough
  is 0 of 11 performed. The automated accessibility checks pass, but no machine can
  tell you what a screen reader actually says.

## Known limits

Measured or decided, not guessed.

- **Addresses are not masked.** There is no address rule, so a street address in a
  header reaches the model and the database. The largest known gap.
- **Two name leaks survive:** an unlabelled name in prose, and one after "Reviewed
  by". The statistical name finder that would catch them is off by default and has
  never been measured for over-masking.
- **Uneven lighting defeats OCR.** Tesseract's global binarisation loses the darker
  half of an unevenly lit page — 6 of 10 tuning cases unreadable at a 70% brightness
  ramp. The fix is adaptive thresholding, which is a pipeline change.
- **The OCR confidence threshold is 80, not 90.** 90 drives dangerous candidates to
  zero on every variant; 80 does not, and was chosen for a fifth of the
  unclear-rate cost. That is recorded as accepted risk, not a clean result.
- **OCR time per page on the production box is unmeasured.** 0.7–1.3 s locally; the
  figure that matters is the 2-CPU, 2 GB container's.
- **English only.** The masking rules, the biomarker catalogue and the prompts all
  assume English reports.
- **Free tiers sleep.** The database suspends when idle and the first request after
  a quiet spell is slow, which is what the "waking up" banner is for.
- **The biomarker pages are reviewed, by one person, against two sources each.** All
  21 were read on 2026-11-30. That is one reader's judgement against MedlinePlus and
  NHS pages, not clinical review by a practitioner, and the pages state no numeric
  reference range at all — they point at the one printed on your own report, because
  ranges differ between labs.
- **Everything measured is synthetic.** 31 invented reports are not a claim about
  real lab paperwork.

## How it was built

I designed it and wrote the specifications; the code was written phase by phase
with [Claude Code](https://claude.com/claude-code) against those documents. The
design docs are in [`docs/`](docs/) and they are the source of truth — code that
disagrees with them is a bug in one or the other:

| Doc | What's in it |
|---|---|
| [`docs/plan.md`](docs/plan.md) | Scope, stack, data model, auth design, deployment, build order |
| [`docs/dataflow.md`](docs/dataflow.md) | Pipeline stages, sequence diagrams, error codes, retention |
| [`docs/api-contract.md`](docs/api-contract.md) | **The API's source of truth** — every endpoint, shape, error code and SSE event |
| [`docs/evaluation.md`](docs/evaluation.md) | How accuracy is measured, and every committed baseline |
| [`docs/design-system/`](docs/design-system/) | Tokens, components and voice — the styling source of truth |
| [`docs/ui/`](docs/ui/) | The approved mockups every screen was built against |
| [`docs/phase-N-lld.md`](docs/) | The low-level design for each phase, written before the code |
| [`SECURITY.md`](SECURITY.md) | What is stored, what is masked, and where masking stops |

## Layout

```
client/    Next.js (App Router), TypeScript, Tailwind, shadcn/ui, TanStack Query
backend/   Java 21, Spring Boot, Spring AI, Spring Data JPA
deploy/    production compose, Caddyfile, and the deploy and smoke-test scripts
docker/    local Postgres + pgvector init
docs/      design docs
eval/      the synthetic evaluation set and its answer keys
```
