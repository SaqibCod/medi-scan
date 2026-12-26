# Medi-Scan: Project Plan (v3)

Medi-Scan is a web app that explains medical lab reports in plain language. A user uploads a report (PDF, scanned image, or pasted text) or picks a built-in sample report. The app returns the results as structured data with a simple summary, and the user can then ask follow-up questions that are answered from their own report and from curated biomarker reference pages.

Anyone can use the app as a guest with no login. Signing in with Google is optional and unlocks report history and biomarker trends. An admin role opens a usage dashboard.

> **Disclaimer (shown throughout the UI):** This tool is for educational purposes only and is not a substitute for professional medical advice, diagnosis, or treatment.

**Changes since v2**
- **Guest by default:** the full demo still works with no login.
- **Optional Google sign-in:** uses Google's ID token. The backend issues its own short-lived access JWT and a refresh token that is replaced on every use. No passwords and no email service.
- **The $0 token setup:** the access token is kept in memory and the refresh token in `sessionStorage`. A strict Content Security Policy limits the damage from a script-injection bug.
- **Signed-in features:**
  - Report history kept for 30 days.
  - Biomarker trend charts across reports.
  - Account deletion.
  - Reports from the current guest session move to the account on sign-in.
- **Admin role:** an admin dashboard with usage and error stats, granted through config.
- **Authorization model:** every report has exactly one owner, either a guest session or a user. Admin routes use role checks.
- **Staying signed in:** Google auto sign-in keeps users signed in across tabs and return visits, with one refresh family per tab and logout sent to every tab.
- **Key rotation:** signing keys have ids (`kid`) so they can be rotated without signing anyone out.

**Changes since v1**
- **LLM:** a free-tier LLM is the default (Gemini), and OpenAI is an optional provider, so the app costs $0 to run.
- **Hosting:** the backend runs on AWS EC2 (t4g.small) behind Caddy, with Oracle Cloud Always Free as the plan for after the AWS credits run out.
- **Scanned PDFs:** PDFs with no text layer are now detected and sent through OCR.
- **Data model:** handles non-numeric values, stores range limits as numbers, and drops `CRITICAL`.
- **Two-step analysis:** values are extracted first, flags are recomputed in code, and only then is the summary written.
- **Chat:** the report is sent to the model in full; RAG is used over the curated biomarker pages instead.
- **Background processing:** uploads return right away with a status the client polls.
- **Sessions:** a token in a request header instead of a cookie, with ownership checks on every report.
- **Rate limits:** the daily LLM cap is stored in Postgres, and client IPs are read correctly behind the proxy.
- **Masking:** tests now check that lab values survive masking, not only that personal data is removed.
- **Sample reports:** one-click sample reports so nobody needs to upload real data.
- **New pieces:** an extraction accuracy test set, prompt-injection defenses, and per-request token logging.

---

## 1. Goals and Scope

**Goals**
- Accept PDF (text-based or scanned), JPEG/PNG, and raw text reports (max 10 MB), plus one-click sample reports.
- Remove personal information before any text reaches an AI model.
- Turn report text into checked, structured results: test, value, unit, reference range, status flag.
- Explain findings at a 6th-grade reading level and highlight out-of-range values.
- Answer follow-up questions grounded in the uploaded report and curated biomarker pages.
- Provide fast, SEO-friendly biomarker pages.
- **Run at $0.** No paid API or hosting is required.
- Measure extraction accuracy against a fixed test set.
- **Optional Google sign-in** for 30-day report history, biomarker trends, and account deletion.
- **Admin dashboard** behind role-based access.

**Out of scope**
- Real patient data or any compliance claim (HIPAA etc.). The app is a demo meant for synthetic or sample reports.
- Email/password accounts, password reset, email verification, and other identity providers. Google is the only sign-in method.
- Requiring login to use the demo.
- Medical diagnosis or treatment advice.
- Converting units between systems. The app uses the report's own units and ranges.

---

## 2. Tech Stack

| Layer | Choice |
|---|---|
| Frontend | Next.js (App Router), TypeScript, Tailwind CSS, TanStack Query, Recharts |
| Design system | `docs/design-system/` is the styling source of truth: tokens for every colour, space, radius, shadow and type style, and one usage note per component. Geist and Geist Mono are self-hosted through `next/font` — no runtime request to Google Fonts. Icons come only from the project's own `Icon` set; there is no Lucide and no other icon library. shadcn/ui is used only for behaviour primitives (the mobile menu sheet and the toaster), fully restyled with the tokens. |
| Backend | Java 21, Spring Boot, Spring AI, Spring Data JPA, Actuator |
| Document parsing | Apache PDFBox (PDF text and page rendering), Tesseract for OCR — the `tesseract` command-line program run as a child process, **not** Tess4J (see 4.2) |
| PII masking | Regex rules + Apache OpenNLP name finder |
| LLM | Gemini free tier by default; OpenAI as an optional provider. Both sit behind a provider interface and are chosen in config. |
| Embeddings | One fixed embedding model that never changes, separate from the chat provider |
| Database | PostgreSQL 16 + pgvector (Docker locally, Neon free tier in production) |
| Auth | Spring Security (stateless). Google Identity Services on the client. Google ID tokens are verified with Nimbus against Google's public keys. The app's own access JWTs (HS256) are validated by Spring's OAuth2 resource server. |
| Rate limiting | Bucket4j (per IP, or per user when signed in) + a daily counter in Postgres (global) |
| Caching | Caffeine |
| Reverse proxy / TLS | Caddy with automatic Let's Encrypt certificates |
| Hosting | Vercel (frontend), AWS EC2 t4g.small (backend), Neon (database) |

**Cost notes**
- **Gemini free tier:** inputs may be used by the provider to improve its models. That is acceptable here only because the app is built for synthetic data and masks text before sending it.
- **OpenAI:** prepaid and metered, so it stays switched off unless credit is loaded. If it is switched on, set a hard spending cap.
- **Embedding model:** the embedding model sets the size of the pgvector column. Pick it once. Changing it later means re-embedding everything and migrating the column.
- **Version checks:** confirm free-tier limits and the exact Spring AI dependency names and versions before pinning them.

---

## 3. Architecture

```
Browser (Next.js on Vercel)
    |  HTTPS + X-Session-Token (guest) or Authorization: Bearer <JWT> (signed in)
    |  Google Identity Services -> ID token -> /api/auth/google
    |  upload -> poll status -> results -> chat (SSE)
    v
Caddy (TLS, Let's Encrypt)  --  EC2 t4g.small (Docker)
    v
Spring Boot API
    |- Validation: file type, magic bytes, size
    |- Async job (status: PENDING -> PROCESSING -> DONE / FAILED)
    |    |- Text extraction: PDFBox -> `tesseract` child process for scanned pages and images / raw text
    |    |- PII masking: regex + OpenNLP, then check that lab values are intact
    |    |- Step 1: structured extraction -> typed Java objects
    |    |- Validation: values must appear in source text; flags recomputed in code
    |    |- Step 2: summary + highlights generated from the validated data
    |- Chat: full report context + RAG over curated biomarker pages -> SSE
    v
PostgreSQL + pgvector (Neon)
```

**Key rules**
- Only masked text is ever sent to the LLM or stored.
- Images are never sent to the LLM. They go through OCR first, then masking.
- Raw uploads are deleted as soon as text has been extracted.
- API keys exist only on the backend.
- Report text is always treated as data, never as instructions (see 4.6).

---

## 4. Features and How They Work

### 4.1 Upload and validation
- The client checks type and size and shows a preview before sending.
- The server validates again: allowed types, file signature (not just extension), 10 MB cap.
- **Sample reports:** "Try a sample report" buttons load bundled synthetic reports (for example a lipid panel, CBC, and thyroid panel) so the demo works without uploading anything.
- **Background processing:** `POST /api/reports` returns a report id immediately with status `PENDING`. Processing runs in the background, and the client polls `GET /api/reports/{id}` until the status is `DONE` or `FAILED`.

### 4.2 Text extraction
- **Text-based PDFs:** PDFBox text extraction.
- **Scanned PDFs:** if a page yields almost no text (below a character threshold), render it to an image with PDFBox at about 300 DPI and run OCR on it. At most 10 such pages per report; more is `DOCUMENT_TOO_LONG`.
- **Images:** OCR, with an image size cap and one OCR job at a time to protect memory. The pixel size is read from the file header before anything is decoded, so a small file that would expand to gigabytes is refused as `UNREADABLE` rather than decoded.
- **How OCR runs:** Tesseract is the `tesseract` command-line program, started as a **child process** with its arguments as a list and no shell. It is never loaded into the JVM through JNA/Tess4J, because a crash in native code inside the JVM takes the whole server down, while a child process can be killed and its memory is returned when it exits. Each page has a timeout, each report has a whole-OCR time budget, and the process's output is capped. A timeout or an output overrun fails the report with `EXTRACTION_FAILED`.
- **Which text came from where:** the report records whether its text came from the PDF text layer, from OCR, or from both (`result.textSource` in the API). The results page uses it to ask the reader to check OCR-read values against the paper report.
- **Raw text:** used as is.

### 4.3 PII masking
1. Regex rules for SSNs, phone numbers, emails, ID/MRN patterns, and dates of birth (only dates next to labels such as "DOB" or "Date of Birth").
2. OpenNLP name finder for person names.
3. Matches are replaced with typed placeholders such as `[NAME]` and `[PHONE]`.
4. **Value integrity check:** any match that falls inside a results table row, or that overlaps a numeric value or a reference range, is skipped and logged as a masking conflict.

Masking is best-effort, not a guarantee. The test suite checks both directions: personal data is removed, and every lab value and reference range survives unchanged. The tests use fake reports with names in awkward positions (headers, footers, signature lines, "Ordered by" fields).

### 4.4 Structured extraction (two steps)

**Step 1: extraction.** Two separate shapes are involved, and keeping them apart is the point of this section.

**What the model is asked for.** Strings as printed, nothing else:

```java
// The step-1 model schema. No numbers, no bounds, no flags.
record ModelRow(
    String testName,
    String rawValue,           // exactly as printed: "5.4", "<0.5", "Negative", "Trace"
    String unit,               // or null
    String referenceRangeText  // exactly as printed: "3.5-5.0", "<200", "Negative"
) {}

record ModelExtraction(List<ModelRow> biomarkers, String collectedOn) {}
```

**What code produces and stores.** Validation turns each `ModelRow` into the shape the API returns:

```java
enum Flag { LOW, NORMAL, HIGH, UNKNOWN }

record Biomarker(
    String testName,
    String rawValue,
    Double numericValue,      // parsed in code; null when the value is not numeric
    String unit,
    String referenceRangeText,
    Double refLow,            // parsed in code; null if the range has no lower bound
    Double refHigh,           // parsed in code; null if the range has no upper bound
    Flag flag                 // always computed in code
) {}

record ExtractionResult(List<Biomarker> biomarkers) {}
```

`numericValue`, `refLow`, `refHigh`, the flag, and every count are always computed in code from the model's strings, and are never requested from the model. Asking the model for a number it could silently round, or for a flag it could get backwards, would put an unchecked value in front of a patient. Keeping the schema to strings means the only thing the model can get wrong is what it transcribed, which the value check below catches.

**Validation in code**
- **Value check:** every `rawValue` must appear in the masked source text. Rows that don't are dropped and logged, which stops the model from inventing values.
- **Number parsing:** `numericValue`, `refLow`, and `refHigh` are re-parsed from the raw strings in code and are not trusted from the model.
- **Flag recomputation:**
  - `LOW` or `HIGH` when the number falls outside the parsed bounds.
  - `NORMAL` when it falls inside them.
  - `UNKNOWN` when the value is qualitative or the range can't be parsed (for example, ranges that depend on sex or age).
- **No critical flag:** `CRITICAL` is deliberately left out. Critical values use separate cutoffs that can't be worked out from a reference range.
- **Low-confidence OCR values:** on a report whose text came from OCR, each value is checked against the per-word confidence Tesseract reported for the characters it was read from. A value below the confidence threshold keeps its printed text but gets `UNKNOWN` and no `numericValue`, and is left out of trends. The same applies to a reference range or a collection date read with low confidence. OCR turns `5.4` into `54` often enough that a confident flag on a doubtful number is the worst failure this app can have, so an uncertain value is reported as uncertain instead of judged.

**Step 2: summary.** A second LLM call receives only the validated biomarker list, not the raw text:

```java
record ReportSummary(String patientSummary, List<String> highlights) {}
```

- **Reading level:** the summary is written at a 6th-grade level.
- **Highlights:** only markers flagged `LOW` or `HIGH` in code.
- **No contradictions:** because the summary is written from the checked data, it can't disagree with the flags.

### 4.5 Chat
- **Report context:** a lab report is short, so the full masked text plus the validated biomarker list goes straight into the prompt. Nothing is chunked, so no table rows get split.
- **RAG over biomarker pages:** the curated pages from 4.7 are chunked, embedded, and stored in pgvector. General questions ("What does TSH do?") retrieve from this reviewed content.
- **Grounding:** answers use only the report and the retrieved pages. If the answer isn't there, the app says so.
- **Medical advice:** diagnosis and treatment questions are declined with a pointer to a clinician.
- **Streaming:** answers stream to the browser over Server-Sent Events.
- **Decision tag:** the model opens every answer with exactly one of `[[ANSWER]]`, `[[DECLINE]]` or `[[NOT_IN_CONTEXT]]`. The server reads that tag, strips it, and maps it to the `finishReason` the contract puts on the `done` event. The tag is the only way the server can know by the end of a stream which of the three an answer was, short of grading the text with a second model. A missing tag counts as `[[ANSWER]]` and the count is logged; a tag repeated later in the text is removed. Nothing in the tag ever reaches the browser.
- **Sentence gate and number guard:** tokens from the model are buffered into whole sentences rather than forwarded one by one, and each sentence is checked before it is sent. The allowed numbers are built from this report — the values and printed ranges, the numbers in the masked text, the flag counts, the collection date, and small list markers. A sentence quoting anything else stops the answer: the model stream is cancelled, one closing `token` event says the answer was stopped, and `sources` and `done {COMPLETE}` still follow. This is the rule that makes "never invent a number" enforceable rather than hopeful, and the price is a short buffering delay instead of a per-token trickle. The curated pages state no numeric ranges, so retrieved text never widens the allowed set.
- **Cache for first questions:** an answer to a question sent with no history is cached in memory, keyed by report id, the normalized question, the prompt version and the model. A hit replays it with `cached: true` and costs no model call and no embedding call. Questions with history are never cached, because the answer depends on the conversation. Most repeats in practice are the four suggested questions on the report page, which is exactly what this catches. The cache is memory only, holds no report or user identity beyond the id, and is dropped when the report is deleted or expires.

### 4.6 Prompt-injection defense
- Report text is wrapped in clear delimiters (for example `<report>...</report>`), and the system prompt says that content inside them is data only.
- The model never has tools or actions it can trigger; it only returns text.
- Output is validated against the schema, and anything off-schema is rejected.
- The test set includes a synthetic report with injected instructions ("Ignore previous instructions...").

### 4.7 Biomarker pages

**Not indexed, and not an SEO surface — decided in 7d.** This section used to be called "SEO
biomarker pages", and the site has always set `robots: { index: false }` at the root layout.
Those two things could not both be true, and the one that goes is the SEO framing: the pages
exist to ground chat in curated content, and a demo built on synthetic data has no business
ranking for medical queries. The `noindex` stays at least until all 21 pages have been
reviewed and approved; revisiting it is a decision for after that, not a consequence of it.

- Curated pages such as `/biomarkers/tsh` and `/biomarkers/ldl-cholesterol`, server-rendered from markdown. The files are read and parsed once per server instance and cached in memory, rather than pre-rendered at build time: the nonce-based CSP makes every page render per request anyway (`SECURITY.md`), so a build-time render would be thrown away.
- OpenGraph metadata and JSON-LD structured data — for how a link looks when it is shared, which is useful whether or not a crawler ever reads the page.
- Content is written and reviewed by me, with sources, and is **the knowledge base for chat RAG** — which is the point of it. Production chat serves only pages with `reviewedOn` set (Phase 5 C5), so an unreviewed page is invisible to chat as well as to search.
- The purpose is to show content modelling and metadata work. It was never to win search traffic — medical results favour well-established sites — and now it is not to attract any.

### 4.8 UX
- Skeleton loaders and React Suspense.
- A processing status view while the background job runs.
- A disclaimer banner and a consent checkbox before upload.
- Results are a table of every marker with its value, the reference range printed on the report, and a flag, per the mockups. Qualitative values show as text. There is no range bar: a bar invites comparison against a scale the report never printed, and the range on one report is not the range on another.
- A "Sign in with Google" button in the header. Guests see what signing in unlocks, but nothing is blocked.

### 4.9 Authentication

There are two kinds of caller, and every report endpoint accepts either.

| Caller | Credential | How it's obtained | Lifetime |
|---|---|---|---|
| Guest | `X-Session-Token` header | `POST /api/sessions` | 24 hours |
| Signed-in user | `Authorization: Bearer <access JWT>` | `POST /api/auth/google`, then `POST /api/auth/refresh` | 15 minutes (refresh token: 7 days) |

If a request carries both, the bearer token wins and the session token is ignored.

**Google sign-in flow**
1. The client loads Google Identity Services and shows the "Sign in with Google" button. Google returns an ID token (a signed JWT) to the page.
   - **The button is Google's own rendered button** (`google.accounts.id.renderButton`), styled through the options Google provides and placed in the slot the design reserves for it. The ID-token flow cannot be started from a custom element, and Google's branding terms require its button, so the app never draws a look-alike.
2. The client sends it to `POST /api/auth/google`, along with the current guest session token if there is one.
3. The backend verifies the ID token:
   - **Signature:** checked against Google's published keys (JWKS, cached).
   - **Issuer:** must be `accounts.google.com` or `https://accounts.google.com`.
   - **Audience:** must equal `GOOGLE_CLIENT_ID`.
   - **Expiry:** must not have passed.
4. The backend finds or creates the user by Google `sub`. It stores only `sub` and a display name, not the email address or the profile photo.
5. If a guest session token was sent, that session's reports move to the user. Their retention is extended to 30 days, and the guest session is deleted.
6. The backend returns its own access token and refresh token.

**Access token (JWT)**
- Signed with HS256. The keys are listed in `JWT_SIGNING_KEYS`, each 32 random bytes with a key id (`kid`). `JWT_CURRENT_KID` picks the signing key, and verification accepts any listed key by `kid`.
- Claims: `sub` (user id), `role`, `iss`, `aud`, `iat`, `exp`, `jti`. The header carries `kid`.
- Valid for 15 minutes.
- Validated by Spring Security's OAuth2 resource server. No database lookup per request.

**Refresh token**
- 32 random bytes. Only its SHA-256 hash is stored, in `refresh_token`.
- **Rotation:** every `POST /api/auth/refresh` revokes the token used and issues a new one in the same "family".
- **Reuse detection:** if a revoked token is used again, someone has a stolen copy, so the whole family is revoked and the user must sign in again.
- **Expiry:** valid for 7 days from issue. A family can't outlive 30 days from the original sign-in.
- **Logout:** `POST /api/auth/logout` revokes the family.

**Token storage on the client (the $0 setup)**
- **Access token:** kept in a JavaScript variable in memory only, so it is gone on reload.
- **Refresh token:** kept in `sessionStorage`, one per tab. On reload, the client calls `/api/auth/refresh` to get a new access token.
- **New tabs and returning visits:** Google auto sign-in (`auto_select: true`) signs the user in without a click if they signed in before and are still logged into Google.
  - Each tab gets its own refresh-token family, so tabs never race on refresh.
  - **Duplicated tabs** are the exception the browser hands us: "Duplicate tab" copies `sessionStorage`, so the copy starts life holding the original's refresh token. Two tabs rotating one token is exactly what reuse detection is built to catch, and it would sign the user out of both. On start, each tab checks over `BroadcastChannel` whether another live tab already owns its tab id; a copy drops the inherited refresh token and signs in again through auto sign-in. The guest token is safe to share and is kept.
  - Report pages wait for sign-in to resolve, about 2 seconds at most, before fetching. That way a report opened in a new tab doesn't 404 as a guest.
  - If Google skips auto sign-in, the tab continues as a guest with the normal button.
- **Logout in every tab:** logout is sent to every tab over `BroadcastChannel`. Each tab revokes its own family and calls `disableAutoSelect()`, so the user isn't signed straight back in.
- **Guest sessions:** created lazily on the first guest action that needs one, not on page load.
- **Refreshing:** the client refreshes once on `401 TOKEN_EXPIRED` or `401 TOKEN_INVALID`, then retries once.
- **Why not cookies:** the frontend (Vercel) and API (EC2) are on different sites, and Safari blocks third-party cookies. The cookie-based setup needs both on one domain, which costs a paid domain.
- **The trade-off:** a script-injection (XSS) bug could read `sessionStorage`. Mitigations:
  - A strict Content Security Policy (see section 6).
  - No `dangerouslySetInnerHTML`.
  - Model output rendered as sanitized markdown with raw HTML disabled.
  - Short access token life.
  - Refresh token rotation with reuse detection.
  - The README explains this trade-off.

**Signing key rotation**
- **When:** at least once a year, whenever the backend moves hosts, and immediately on any suspected leak.
- **How:** add the new key and make it current, keep the old one for 15 minutes (the access token lifetime), then remove it.
- **Effect on users:** none. Refresh tokens don't depend on the signing key, and a leftover old-key token just triggers one silent refresh.
- **Details:** in `docs/dataflow.md` section 3.7.

**CSRF.** No cookies carry credentials, so cross-site request forgery doesn't apply. CSRF protection is disabled in Spring Security, and the reason is documented in a comment.

### 4.10 Authorization

- **Ownership:** every report has exactly one owner, either `session_id` (guest) or `user_id` (signed in). A database check constraint enforces exactly one.
- **Report access:** every report query filters by the caller's owner id. Someone else's report returns 404, never 403, so the API never confirms that an id exists.
- **Roles:** `USER` and `ADMIN`. Guests have no role.
- **Admin grant:** granted only through config. Google `sub` values listed in `ADMIN_GOOGLE_SUBS` get `ADMIN` on sign-in. There is no UI to grant roles.
- **Admin routes:** `/api/admin/**` requires `ADMIN` (`@PreAuthorize("hasRole('ADMIN')")` plus a matcher in the filter chain).
- **Signed-in-only routes:** `/api/me/**` and `/api/trends/**` return `401 AUTH_REQUIRED` for guests.

### 4.11 History and trends (signed-in only)

- **History:** a "My reports" page lists the user's reports, newest first, paginated.
- **Trends:**
  - **What they are:** pick a biomarker and see its value across reports on a line chart, drawn against the reference range.
  - **Matching:** biomarkers are matched across reports by `biomarkerSlug` when one exists, otherwise by normalized test name.
  - **Units:** points with different units are never put on the same chart. The API groups points by unit.
  - **Dates:** each point is dated by the report's collection date when step 1 can extract it (`collectedOn`), otherwise by upload date. Collection dates are kept by masking. Only dates next to birth-date labels are masked.
- **Account deletion:** `DELETE /api/me` deletes the user, all their reports, and all refresh tokens in one cascade.

### 4.12 Admin dashboard

`/admin` shows:
- LLM calls and tokens per day, against the daily cap
- report counts by status and by failure code
- average processing time per source type
- counts of masking conflicts
- rate-limit rejections per day
- how chat answers finished: answers, cache hits, declines, questions the content doesn't cover, and the answers the number guard stopped
- how many values OCR read too unclearly to flag

The last two groups are the safety numbers. A rising count of guard stops or unclear values is the first sign that a prompt or the OCR install has drifted, and without a page to show them nobody would see it.

It reads only aggregated counts. It never shows report content, ids of other users' reports, or user names. Chat is no exception: the counters record how an answer finished and nothing about what was asked or said.

---

## 5. Rate Limiting and Cost Control

- **Per caller:** 10 uploads per hour plus a chat message limit (Bucket4j). Limits are keyed by user id when signed in, and by client IP otherwise. The real client IP is read from `X-Forwarded-For`, set by Caddy, with `server.forward-headers-strategy=framework`.
- **Auth endpoints:** `POST /api/auth/google` and `POST /api/auth/refresh` are limited to 10 per minute per IP.
- **Global:** a daily LLM call cap stored in a Postgres table (`llm_usage(day, calls)`), so it survives restarts and redeploys.
- **Caching:** Caffeine caches biomarker page retrieval and repeated identical questions.
- **Over-limit responses:** when a limit trips, return HTTP 429 with a friendly "demo is at capacity" message.
- **Usage logging:** every LLM call logs provider, model, input and output tokens, and latency (never content).

---

## 6. Security and Privacy

- **API keys:** none in the frontend. All LLM calls go through the backend.
- **Logs:** no raw or unmasked content.
- **Retention:** raw uploads are deleted right after extraction. Guest sessions and their reports auto-delete after 24 hours, and signed-in users' reports after 30 days, via a scheduled job. Reads also refuse anything past `expires_at`.
- **Minimal user data:** users are stored as Google `sub`, display name, role, and timestamps only. No email address and no photo. Accounts with no sign-in for 180 days are deleted.
- **Tokens:** session tokens and refresh tokens are stored only as SHA-256 hashes. `JWT_SIGNING_KEYS` and `GOOGLE_CLIENT_ID` come from the environment. Local and production use different signing keys.
- **Content Security Policy:** nonce-based `script-src` (`'self' 'nonce-…' 'strict-dynamic'`), set per request in the Next.js middleware rather than as a static `next.config` header. `style-src` keeps `'unsafe-inline'`, for styles only. The full policy, the reason `style-src` is the exception, and what the nonce costs in rendering are in `SECURITY.md`. Google Identity Services is added to `script-src`, `connect-src` and `frame-src` in phase 7c, when sign-in ships.
- **No third-party scripts** other than Google Identity Services. No analytics or tag managers.
- **HTTPS:** HTTPS only, terminated by Caddy. CORS is restricted to the Vercel origin.
- **Guest session token:** the backend issues a random token when a session starts. The client stores it in `sessionStorage` and sends it as an `X-Session-Token` header. No cookies are used, so Safari's third-party cookie blocking isn't an issue.
- **Signed-in tokens:** see section 4.9.
- **Ownership checks:** report ids are random UUIDs, and every report endpoint checks that the report belongs to the caller (session or user). Anything else returns 404.
- **SECURITY.md:** documents the masking limits, the synthetic-data policy, and the free-tier LLM data terms.

---

## 7. Data Model

- `app_user(id UUID, google_sub UNIQUE, display_name, role, created_at, last_login_at)`
- `refresh_token(id, user_id, family_id, token_hash UNIQUE, issued_at, expires_at, revoked_at, family_started_at)`
- `session(id, token_hash, created_at, expires_at)`
- `report(id UUID, session_id NULL, user_id NULL, source_type, status, error_code, collected_on NULL, created_at, started_at NULL, finished_at NULL, expires_at)`. A check constraint requires exactly one of `session_id` and `user_id`. Both foreign keys use `ON DELETE CASCADE`. `started_at` and `finished_at` bound the job run and feed the processing-time stats; both are null until the job reaches that point. Phase 2 creates the table with `session_id NOT NULL` and no `user_id`; Phase 6 adds `user_id`, makes `session_id` nullable, and adds the check constraint.
- `report_text(report_id, masked_text)`. Written only when the report reaches `DONE`, in the same transaction as the biomarkers and summary, so a failed report stores no text.
- `biomarker(id, report_id, position, test_name, test_name_norm, biomarker_slug, raw_value, numeric_value, unit, reference_range_text, ref_low, ref_high, flag)`. `position` keeps the order the values had in the report and is what results are ordered by. `test_name_norm` is lowercase with punctuation removed, used to match markers for trends.
- `report_summary(report_id, patient_summary, highlights_json)`
- `llm_usage(day, calls)`
- `daily_stats(day, input_tokens, output_tokens, reports_created, reports_failed, rate_limit_rejections, masking_conflicts)`
- `daily_failure(day, code, count)`
- `daily_processing(day, source_type, total_ms, count)`

The three stats tables are counters only, kept for 90 days, with no report ids, user ids, or content. They feed the admin dashboard and survive report retention.
- `vector_store` (managed by Spring AI; holds only biomarker reference page chunks)

No names from reports, birth dates, contact details, or email addresses are stored. The only user name stored is the Google display name, for the header.

---

## 8. API

Report endpoints accept either a guest `X-Session-Token` or a signed-in `Authorization: Bearer` token. The full contract is in `docs/api-contract.md`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/google` | Exchange a Google ID token for app tokens; can claim the guest session's reports |
| POST | `/api/auth/refresh` | Rotate the refresh token and get a new access token |
| POST | `/api/auth/logout` | Revoke the refresh token family |
| GET | `/api/me` | Current user (signed in only) |
| DELETE | `/api/me` | Delete the account and all its data |
| GET | `/api/reports` | List the caller's reports (paginated) |
| GET | `/api/trends` | Biomarker values across reports (signed in only) |
| GET | `/api/admin/stats` | Aggregated usage stats (admin only) |
| POST | `/api/sessions` | Start an anonymous session; returns a token |
| POST | `/api/reports` | Upload a file or text, or pick a sample; returns id + `PENDING` |
| GET | `/api/reports/{id}` | Status, and when `DONE`, the analysis and summary |
| POST | `/api/reports/{id}/chat` | Ask a question (SSE stream) |
| DELETE | `/api/reports/{id}` | Delete the report and its data |
| GET | `/api/samples` | List the bundled sample reports |
| GET | `/actuator/health` | Health check |

---

## 9. Repository Structure

```
medi-scan/
├── client/
│   ├── app/
│   │   ├── page.tsx
│   │   ├── reports/[id]/
│   │   ├── biomarkers/        (index, and [slug] per curated page)
│   │   └── styles/           (generated tokens.css, ds.css, globals.css)
│   ├── content/biomarkers/   (curated markdown, also indexed for RAG)
│   ├── components/
│   │   ├── ds/               (design-system components, ported from docs/design-system/)
│   │   ├── shell/            (header, mobile menu, footer, disclaimer)
│   │   ├── system/           (404, 401, 403, 500, 503 screens)
│   │   └── notices/          (banners, inline notices, toasts)
│   ├── lib/
│   ├── scripts/build-tokens.mjs  (tokens.json → app/styles/tokens.css)
│   ├── e2e/                  (Playwright)
│   └── package.json
├── docs/
│   ├── plan.md, dataflow.md, api-contract.md, evaluation.md
│   ├── phase-<n>-lld.md       (one low-level design per phase)
│   ├── design-system/         (tokens.json, voice and component rules — styling source of truth)
│   └── ui/screens/            (PNGs of the approved mockups, one per artboard)
├── backend/
│   ├── src/main/java/.../
│   │   ├── auth/          (Google token check, JWT issue, refresh rotation, security config)
│   │   ├── session/       (guest token issue, guest auth filter)
│   │   ├── user/          (me, account deletion, history)
│   │   ├── trends/        (biomarker matching across reports)
│   │   ├── admin/         (aggregated stats)
│   │   ├── upload/        (controllers, validation, async jobs)
│   │   ├── extract/       (pdf, scanned-pdf fallback, ocr, text)
│   │   ├── mask/          (regex, opennlp, integrity check)
│   │   ├── analysis/      (extraction, validation, flagging, summary)
│   │   ├── llm/           (provider interface, Gemini, OpenAI, usage logging)
│   │   ├── chat/          (context building, biomarker RAG, SSE)
│   │   ├── ratelimit/     (Bucket4j filter, daily cap)
│   │   ├── retention/     (cleanup job)
│   │   └── config/
│   ├── src/main/resources/ (application.yml, OpenNLP models, sample reports)
│   ├── src/test/resources/eval/ (synthetic reports + expected JSON)
│   ├── pom.xml
│   └── Dockerfile            (multi-arch: arm64 + amd64)
├── deploy/                       (phase 8; run on the server, never from CI)
│   ├── docker-compose.prod.yml
│   ├── Caddyfile
│   ├── setup-server.sh           (once: Docker, swap, unattended upgrades)
│   ├── deploy.sh                 (pull a tag, restart, wait for health, --rollback)
│   └── smoke-test.sh             (the checks that say a deployment is good)
├── .github/workflows/
│   ├── ci.yml                    (pull requests: backend verify, client checks)
│   └── backend-image.yml         (main: build arm64, push to GHCR)
├── docker/postgres/init-extensions.sql
├── docker-compose.yml
├── .env.example
├── .env.production.example       (phase 8; names only, no values)
├── README.md
└── SECURITY.md
```

---

## 10. Configuration (`.env.example`)

```
LLM_PROVIDER=gemini                # gemini | openai
GEMINI_API_KEY=
GEMINI_CHAT_MODEL=<free-tier model>   # extraction and summary; measure before changing
CHAT_MODEL=<free-tier model>          # chat only (phase 5), separate so the phase 3 baseline cannot move
OPENAI_API_KEY=                    # optional, leave empty to disable
OPENAI_CHAT_MODEL=<small, low-cost model>
EMBEDDING_PROVIDER=gemini          # fixed once chosen
EMBEDDING_MODEL=<embedding model>
EMBEDDING_DIMENSIONS=768           # must match the pgvector column; changing it needs a migration
RAG_REQUIRE_REVIEWED=true          # index only pages with reviewedOn set; false in local
DATABASE_URL=jdbc:postgresql://localhost:5433/mediscan   # 5433 avoids a natively installed Postgres on 5432
DATABASE_USER=
DATABASE_PASSWORD=
ALLOWED_ORIGIN=http://localhost:3000
RATE_LIMIT_UPLOADS_PER_HOUR=10
RATE_LIMIT_SESSIONS_PER_HOUR=20    # per IP; api-contract.md 1.6
RATE_LIMIT_CHAT_PER_HOUR=30        # per user or IP; api-contract.md 1.6
GLOBAL_DAILY_LLM_CALLS=500
UPLOAD_TEMP_DIR=                   # blank uses the default under the system temp directory
OCR_ENABLED=true                   # false rejects images with 415 and skips the scanned-page fallback
OCR_COMMAND=tesseract              # path to the tesseract program
OCR_TESSDATA_DIR=                  # blank uses the system tessdata; set to use tessdata_best
OCR_PSM=4                          # Tesseract page segmentation mode
RETENTION_HOURS=24                 # guest sessions
USER_RETENTION_DAYS=30             # signed-in users' reports
INACTIVE_ACCOUNT_DAYS=180
GOOGLE_CLIENT_ID=<web client id from Google Cloud console>   # public, not a secret
JWT_SIGNING_KEYS=k2026a:<base64 key>   # comma-separated kid:key pairs; generate with: openssl rand -base64 32
JWT_CURRENT_KID=k2026a
JWT_ISSUER=medi-scan
JWT_AUDIENCE=medi-scan-api         # access token `aud`; api-contract.md 2.3
ACCESS_TOKEN_TTL_MINUTES=15
REFRESH_TOKEN_TTL_DAYS=7
REFRESH_FAMILY_MAX_DAYS=30
ADMIN_GOOGLE_SUBS=<comma-separated Google sub ids>
MASK_OPENNLP_ENABLED=false         # the statistical name finder; off by default (SECURITY.md)
DOMAIN=api.example.duckdns.org     # used by Caddy for TLS
TAG=<image tag>                    # phase 8: which ghcr.io image deploy/docker-compose.prod.yml runs

# client/.env.local
NEXT_PUBLIC_API_URL=http://localhost:8080
NEXT_PUBLIC_GOOGLE_CLIENT_ID=<same web client id>
NEXT_PUBLIC_SITE_URL=http://localhost:3000   # absolute URLs in metadata and sitemap.xml; empty leaves the sitemap empty
NEXT_PUBLIC_FEATURE_OCR=true       # phase 4: accept photos and scanned PDFs
NEXT_PUBLIC_FEATURE_SIGNIN=true    # phase 7c: sign-in, history, trends
NEXT_PUBLIC_REPO_URL=              # optional; the footer's GitHub link is hidden when unset
```

**The embedding settings are fixed once chosen.** `EMBEDDING_MODEL` and `EMBEDDING_DIMENSIONS` are written into the `content_index` table alongside each page's hash, and the vector size is fixed by the `vector_store` column. Changing either one re-embeds every page, and changing the size also needs a new migration. The app refuses to start if the configured size and the column disagree.

**Chat settings with no environment variable** — the output token limit, temperature, history budget, cache TTL and size, ping interval, stream timeout, `rag.top-k` and `rag.min-similarity` — are properties with defaults in `application.yml`, listed in `docs/phase-5-lld.md` section 11. They are tuning knobs, not deployment configuration, so they are not in this file.

**Google setup (free):** create an OAuth "Web application" client in Google Cloud console. Add `http://localhost:3000` and the Vercel URL as authorized JavaScript origins. No client secret is needed for the ID token flow.

**Three files, one list.** The block above is the whole set of names; each one lives in exactly one place. The backend's are in `.env.example` (local) and `.env.production.example` (the server). The `NEXT_PUBLIC_*` ones are in `client/.env.example` (local) and in the Vercel project (production) — kept apart from the backend's because every one of them is compiled into the browser bundle, so nothing there can be secret.

### Production values

The names above are the whole list; production differs only in values. `.env.production.example` is the file to copy onto the server, with one comment per variable and **no values** — the server's `/opt/medi-scan/.env` is written by hand, `chmod 600`, and is never in git, never in the image, and never printed by a script.

**Secrets** (never committed, never logged, new for production and not reused from development): `GEMINI_API_KEY`, `DATABASE_PASSWORD`, `JWT_SIGNING_KEYS`. `ADMIN_GOOGLE_SUBS` is not a credential but is not public either.

**Values that must change for production:**

| Variable | Production value |
|---|---|
| `SPRING_PROFILES_ACTIVE` | `prod` — OCR becomes required rather than optional, `RAG_REQUIRE_REVIEWED` defaults true, and the startup check refuses to run without the variables below |
| `ALLOWED_ORIGIN` | the Vercel URL, exactly one origin, no wildcard (contract 1.4) |
| `DATABASE_URL` | the Neon **direct** (non-pooled) connection string, `sslmode=require` |
| `JWT_SIGNING_KEYS`, `JWT_CURRENT_KID` | freshly generated; a development key never goes to production |
| `GOOGLE_CLIENT_ID` | the same client as the frontend, with the Vercel origin added in Google console |
| `ADMIN_GOOGLE_SUBS` | the owner's Google `sub`, the only route to the dashboard |
| `DOMAIN` | the DuckDNS name Caddy holds the certificate for |
| `TAG` | the image tag to run, so a rollback is a tag change |
| `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SITE_URL` | the HTTPS API host and the Vercel URL; the frontend's `connect-src` is built from the first of these |

**Neon connection-pool settings are not environment variables.** They are properties of the `prod` profile, with the reasoning next to them, because they exist to let the database fall asleep (section 11) rather than to be tuned per deployment. `.env.production.example` names them so they can be found, and points at the profile.

---

## 11. Deployment

The design below is Phase 8's, and the low-level design is `docs/phase-8-lld.md`. It has two halves: **Part A** prepares the repo (the files in section 9, no accounts and no secrets), and **Part B** goes live by following `docs/deploy.md`. The runbook is the authority on the steps and the exact commands; this section is the authority on the shape and the reasons.

```text
Vercel (free)  ── Next.js frontend, deploys from main
      │ HTTPS
AWS EC2 t4g.small (ARM, 2 GB) ── Caddy (TLS, DuckDNS name) → Spring Boot (image pulled from GHCR)
      │ TLS
Neon (free) ── Postgres + pgvector
```

**Frontend: Vercel.** Root directory `client/`, production branch `main`. It calls the backend over HTTPS only — a browser blocks calls from an HTTPS page to a plain-HTTP backend.

**Backend: AWS EC2 t4g.small (2 GB RAM, ARM).**
- **Free period:** new AWS accounts get credits on a Free plan that lasts about six months or until the credits are used. Confirm the current terms at signup; the clock starts when the account is created, which is why AWS is the *last* account to open.
- **Container setup:** Docker Compose runs two containers. Caddy terminates TLS with a free Let's Encrypt certificate and proxies to Spring Boot.
- **Domain:** a free DuckDNS subdomain pointed at an Elastic IP. Caddy needs a name to get a certificate for.
- **JVM memory:** the heap is capped with `-XX:MaxRAMPercentage=60` and the container limited to about 1.5 GB, with a 2 GB swap file as a safety net. OCR's native allocations live outside the heap, which is why the percentage is not higher.
- **Instance settings:** ports 80 and 443 from anywhere, 22 from one IP, SSH keys only, and an Elastic IP (billed against credits either way, because a public IPv4 address now is).
- **Budget alert:** an AWS Budget alert at $1 on day one. Public IPv4, EBS storage and data transfer all draw down credits.

**Database: Neon free tier with pgvector.** Postgres stays off the EC2 box to save memory and AWS credits. The first query after Neon has been idle is slow, which is what the frontend's "waking up" banner is for.

**The decisions, and why**

| # | Decision | Reason |
|---|---|---|
| P1 | **GitHub Actions builds the image**, on pushes to `main` that touch `backend/**` and on manual runs. It pushes `ghcr.io/<owner>/medi-scan-backend:<git-sha>` and `:main`. **The server pulls; it never builds.** | Building Java on a 2 GB box can freeze it. An image tagged by commit is reproducible and rolls back by tag. |
| P2 | **The image holds no secrets.** Every value comes from `/opt/medi-scan/.env` on the server, owner-readable only. | The image can be public, and no secret ever reaches git or CI. |
| P3 | **Only Caddy is exposed.** The backend publishes no port and is reachable only on the internal Docker network. Caddy forwards `/api/*` and `/actuator/health`, and answers 404 to everything else. | Smallest surface. An actuator path that is not in the contract should not be reachable at all. |
| P4 | **Neon must be able to sleep.** Nothing in the app may touch the database on a timer more often than hourly, and the container healthcheck must not touch it at all. | The free plan allows 100 compute-hours a month. A database kept awake uses roughly 180 at the smallest size and is then suspended. |
| P5 | **A 2 GB swap file**, with the container limited to about 1.5 GB. | OCR spikes, and a JVM on a 2 GB box has little headroom. |
| P6 | **Elastic IP plus a DuckDNS name.** | Caddy's certificate needs a name that keeps pointing at the same address. |
| P7 | **Deploying is one command over SSH** (`deploy/deploy.sh <tag>`), not a push from CI. | No SSH key in GitHub. Fewer secrets, and the deploy is a deliberate act. Can be automated later. |
| P8 | **Vercel deploys `main`.** Preview deployments do not get the production API as an allowed origin. | `ALLOWED_ORIGIN` names exactly one origin (contract 1.4), and a per-preview URL cannot be in it without widening CORS. |
| P9 | **Production runs the `prod` profile:** OCR required, `RAG_REQUIRE_REVIEWED=true`, the real CORS origin, new JWT keys, `ADMIN_GOOGLE_SUBS` set, and hourly retention. | Matches the guarantees the earlier phases were built against, and the profile refuses to start if a required variable is missing. |

**CI.** `.github/workflows/ci.yml` runs the backend's `verify` and the client's `lint`, `typecheck`, `test` and `build` on pull requests. `.github/workflows/backend-image.yml` builds and pushes the arm64 image (P1). It authenticates to GHCR with the workflow's own `GITHUB_TOKEN` and holds no other secret.

Both run the backend on a **native `ubuntu-24.04-arm` runner**, free and unlimited for public repositories, so there is no cross-building under emulation and the OCR tests exercise a native Tesseract on the architecture production runs. Actions are pinned to commit SHAs, and the image workflow uses the `docker` CLI directly rather than any third-party action.

**After the AWS credits run out:** move the same compose file to Oracle Cloud Always Free (Ampere ARM). The image is already arm64, so only the DNS record, the firewall rules and the env file change.

---

## 12. Testing and Evaluation

**Evaluation:** Phase 3 builds a synthetic dataset of about 30 lab reports with hand-written answer keys, and a runner that sends them through the real pipeline with the real model to measure extraction accuracy, flag correctness, masking leaks, and summary safety. The method, metric definitions, and the committed baseline live in `docs/evaluation.md`; the dataset and runner live in `eval/` and `backend/src/test/java/<base>/eval/`.

**Masking tests:** check that personal data is removed and that every lab value and reference range survives.

**Prompt-injection tests:** synthetic reports with embedded instructions.

**Unit tests:** the range parser and flag recomputation (`<200`, `3.5-5.0`, `>60`, `Negative`, ranges that depend on sex).

**Auth and authorization tests:**
- **Cross-owner access:** user A can't read, chat with, or delete user B's report. A guest can't access a user's report, and the other way round. All of these return 404.
- **Guest restrictions:** guests get `401 AUTH_REQUIRED` on `/api/me`, `/api/trends`, and `/api/admin/**`.
- **Role checks:** a `USER` gets `403 FORBIDDEN` on `/api/admin/**`.
- **Google token checks:** rejected for wrong audience, wrong issuer, expired, or a bad signature. Tests use a local test key set (JWKS), not Google.
- **Refresh rotation:** a used refresh token stops working, and reusing it revokes the whole family.
- **Expired tokens:** an expired access token returns `401 TOKEN_EXPIRED`.
- **Claiming guest reports:** guest reports move to the user, get a 30-day expiry, and the guest session is deleted.
- **Account deletion:** removes reports, report data, and refresh tokens.

---

## 13. Risks and Mitigations

| Risk | Mitigation |
|---|---|
| Personal data slips through masking | Layered masking, sample reports, synthetic-data policy, no raw logging, 24h retention |
| Masking corrupts lab values | Value integrity check, two-way masking tests |
| Wrong extraction or invented values | Strict schema, values must appear in source, flags recomputed in code, eval set |
| Summary contradicts flags | Summary generated from validated data in a second call |
| Prompt injection via report text | Delimiters, no tools, schema validation, injection tests |
| LLM cost or quota limits | Free-tier default, Postgres-backed daily cap, caching, OpenAI off by default |
| Free-tier LLM data use | Synthetic-data framing, masking before every call, documented in SECURITY.md |
| OCR memory pressure | 2 GB instance, heap cap, swap, image size cap read from the header before decoding, one OCR job at a time, OCR in a child process that can be killed on timeout |
| OCR misreads a number and the app flags it confidently | Per-word confidence from the same OCR run; a low-confidence value gets `UNKNOWN` and no number; the results page says the text came from OCR; measured on OCR cases in the eval set with a zero target for dangerous flag errors |
| Slow processing / HTTP timeouts | Background jobs with status polling |
| Unauthorized report access | UUIDs, one owner per report, ownership check on every endpoint, authorization tests |
| Token theft through XSS (tokens in browser storage) | Strict CSP, no raw HTML rendering, 15-minute access tokens, refresh rotation with reuse detection |
| Forged Google sign-in | Full ID token verification (signature, issuer, audience, expiry) |
| Signed-in users upload real data | Consent checkbox repeats the synthetic-data policy, minimal user data, 30-day retention, one-click account deletion |
| AWS credits run out | Budget alert, arm64 image ready to move to Oracle Always Free |
| Over-claiming medical value | Educational framing, no critical flag, decline diagnosis questions |

---

## 14. Build Order

**Phase numbers are labels, not positions.** Each phase keeps the number it was given when the work was first described, because code comments, migrations, and the design docs refer to "Phase 2" or "Phase 6" by name. The order of this list is the build order; the numbers in the labels are not. Phase 6 is split into 6a (accounts backend) and 6b (the data endpoints it enables), and 6a is built before phases 3, 4, and 5 so that chat is written against the final ownership model instead of being rewritten once users exist.

Phase 7 is split into 7a to 7d (see item 8), and **7a and 7b are built before phases 4 and 5**. The frontend foundation — tokens, components, the shell, the API client — is what every later screen is drawn on, and OCR and chat both need a UI to be worth anything. Building it now also means the design system is ported once, against the design docs, rather than retrofitted onto screens that already exist. 7b follows immediately because it is what turns that foundation into something a visitor can actually use, and because OCR and chat both hang off screens it builds: the upload panel and the report page.

The remaining order is **7a → 7b → Phase 4 → Phase 5 → 7c → 7d → Phase 8**. Deployment is Phase 8 and nothing before it. **The current phase is 8 (deploy and harden).**

7d's work is built and measured, and one thing it listed is still unrun: the NVDA screen-reader walkthrough, 0 of 11 checks performed (`docs/accessibility.md` 3.2). That keeps 7d formally open and is recorded as unrun rather than passed, but it does not block deployment — `docs/deploy-readiness.md` section 9 says which it is.

1. **Foundation (Phase 1) — done:**
   - Monorepo setup.
   - Docker Postgres + pgvector.
   - Spring Boot and Next.js skeletons.
   - Health endpoint and CORS.
   - Session tokens and ownership checks.
2. **Text and PDF pipeline (Phase 2) — done:**
   - Upload with background jobs and status.
   - PDFBox extraction.
   - Masking with the integrity check.
   - Step-1 extraction, validation, and flag recomputation.
   - Step-2 summary.
   - Sample reports.
3. **Accounts, backend only (Phase 6a) — done:**
   - Spring Security filter chain for guest and bearer callers.
   - Google sign-in, JWT issue with `kid`, and refresh rotation.
   - Users, and reports owned by a user.
   - Claiming guest reports at sign-in.
   - `/api/me` and account deletion.
   - The admin role and the `/api/admin/**` rule (no admin endpoint yet).
   - Authorization tests.

   Built here, before the pipeline work that follows, because every later phase reads or writes reports through the owner model. Chat in particular would otherwise be built against guest-only ownership and rewritten. No frontend work: the sign-in UI ships with phase 7.
4. **Evaluation (Phase 3) — done:** the synthetic test set and the scoring runner, built before OCR so every later change is measured. Method and baseline: `docs/evaluation.md`.
5. **OCR (Phase 4) — done:** the `tesseract` command-line program, run as a child process, for images and the scanned-PDF fallback, feeding the same pipeline. Values OCR read with low confidence are never flagged (4.2, 4.4). Low-level design: `docs/phase-4-lld.md`; results in `docs/evaluation.md`.
6. **Chat (Phase 5) — done:**
   - Curated biomarker content and embeddings.
   - Report-context chat with RAG and SSE.
   - Prompt-injection defenses, the decision tag, and the number guard (4.5).
   - Rate limits and the Postgres daily cap.
   - Caching and token logging.
   - The chat panel on the report page from 7b.

   Low-level design: `docs/phase-5-lld.md`.
7. **History, trends, and admin stats (Phase 6b) — done:**
   - `GET /api/reports` (history list).
   - `GET /api/trends` and `GET /api/trends/markers`.
   - `GET /api/admin/stats`.
8. **Frontend (Phase 7),** split into four parts. The design system (`docs/design-system/`) and the approved mockups (`docs/ui/`) are the reference for all four.
   - **7a — Foundation — done:** design tokens and the two themes, the 19 design-system components, the app shell, the API client, the lazy guest session, the backend wake check, banners, inline notices and toasts, the six system screens, and the privacy page. Low-level design: `docs/phase-7a-lld.md`.
   - **7b — The product — done:** landing page, the upload panel, samples, report processing, the results and failed states, and the biomarker explainer page. Low-level design: `docs/phase-7b-lld.md`.
   - **7c — Accounts — done:** Sign in with Google, auto sign-in, token refresh, cross-tab logout, the duplicated-tab guard, the CSP entries Google needs, My reports, Account, and Trends. The sign-in control is Google's own rendered button (4.9). Low-level design: `docs/phase-7c-lld.md`.
   - **7d — Admin and polish — done, bar one unrun check:** the admin dashboard (4.12), the accessibility pass, performance, SEO and metadata, and the polish and leftovers from the earlier phases. It also makes the chat and OCR counters readable, which is the one backend change in the phase and the only one left in Phase 7. The NVDA screen-reader walkthrough is deferred and unrun. Low-level design: `docs/phase-7d-lld.md`; readiness: `docs/deploy-readiness.md`.

   The chat UI is built with Phase 5, on the report page from 7b.
9. **Deploy and harden (Phase 8) — current.** Split in two, because only one half can be done in a repository.
   - **Part A, in the repo:** the `prod` profile (health groups, hourly retention, the Neon pool, fail-fast on a missing variable), the two CI workflows, `deploy/` (production compose, Caddyfile, the setup, deploy and smoke-test scripts), `.env.production.example`, the frontend's production env, the README, and `docs/deploy.md`. Tested with a local production-like run: Caddy and a local Postgres standing in for Neon. **Nothing is deployed, no account is created, and no secret is written.**
   - **Part B, going live:** the runbook in `docs/deploy.md` — accounts, the budget alert, Neon, EC2, DuckDNS, the server, Google console, Vercel, then the smoke test and the first week of cost checks. Its prerequisites are in `docs/deploy-readiness.md`; the biomarker page review is the one that blocks chat.

   Section 11 holds the design and the decisions. Low-level design: `docs/phase-8-lld.md`.
