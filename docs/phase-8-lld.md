# Phase 8: Deploy and harden (low-level design)

Branch for the repo work: `feat/phase-8-deploy`, created from `dev`.

This phase puts Medi-Scan online at $0, and makes it safe to leave running. It has two parts:

| Part | Who | When |
|---|---|---|
| **A. Prepare the repo** | Claude Code | Now. No accounts, no secrets, nothing deployed. |
| **B. Go live** | Me, following `docs/deploy.md`, with Claude Code helping by reading outputs | When I'm ready. The AWS 6-month free period starts when the AWS account is created, so Part B can wait. |

**Target setup**

```text
Vercel (free)  ── Next.js frontend, deploys from main
      │ HTTPS
AWS EC2 t4g.small (ARM, 2 GB) ── Caddy (HTTPS, DuckDNS name) → Spring Boot (Docker image from GHCR)
      │ TLS
Neon (free) ── Postgres + pgvector
```

Fallback after the AWS credits end: Oracle Cloud Always Free (ARM). It uses the same image and compose file.

**References**
- `docs/plan.md` 11 (deployment) and 10 (configuration).
- `docs/deploy-readiness.md` (from 7d): the blockers.
- `SECURITY.md`.
- `docs/api-contract.md` 1.4 (CORS) and 7 (health).

---

## 1. Blockers before Part B (from `docs/deploy-readiness.md`)

Part B doesn't start until each item is done or I've accepted it in writing:
1. **Biomarker pages reviewed** (`reviewedOn` set). Production chat only uses reviewed pages (Phase 5 C5).
2. **Privacy page placeholders filled:** contact email, my name, "last updated".
3. **Evaluation baselines** meet their approved thresholds (extraction, OCR, chat).
4. **README** written (section 7).

---

## 2. Decisions (already made, confirm at the approval point)

| # | Decision | Reason |
|---|---|---|
| P1 | **Build the image in GitHub Actions** on pushes to `main` (backend paths) and on manual runs. Use a native ARM runner if it's available for this repo, otherwise QEMU with `buildx`. Push to GHCR as `ghcr.io/<owner>/medi-scan-backend:<git-sha>` and `:main`. **The server pulls. It never builds.** | Building Java on a 2 GB box can freeze it. The image is reproducible and can be rolled back by tag. |
| P2 | **The image holds no secrets.** All config comes from `/opt/medi-scan/.env` on the server (owner-only permissions). | The image can be public. Secrets never touch git or CI. |
| P3 | **Only Caddy is exposed** (ports 80 and 443). The backend listens on the internal Docker network only. Caddy forwards `/api/*` and `/actuator/health`, and nothing else. | Smallest surface. |
| P4 | **Neon must be able to sleep** (section 4). The app must not keep the database awake on its own. | The free plan has 100 compute-hours a month. A database that never sleeps uses about 180 at the smallest size, and Neon then suspends it. |
| P5 | **2 GB swap file on the server.** The container memory limit is about 1.5 GB, with the heap at 60% of it. | OCR spikes and the JVM on a 2 GB box. |
| P6 | **Elastic IP plus a DuckDNS name.** | A fixed address for Caddy's HTTPS certificate. Public IPv4 is billed either way and comes out of the credits. |
| P7 | **Deploying the backend is one command** (`deploy/deploy.sh <tag>`) run over SSH. No automatic deploy from CI to the server yet. | Fewer secrets in CI (no SSH key in GitHub). Can be automated later. |
| P8 | **Vercel deploys the frontend from `main`.** Preview deploys for PRs use the same production API only if I allow it. Default: previews have sign-in off and point to the production API read-only paths (samples, health). Claude Code checks what's practical and proposes. | No surprise traffic, and no CORS confusion. |
| P9 | **Production profile:** `prod`, with `OCR_ENABLED=true`, `RAG_REQUIRE_REVIEWED=true`, the real CORS origin, new JWT keys, and `ADMIN_GOOGLE_SUBS` set. | Matches earlier phases. |

---

## 3. Part A: repo files (Claude Code)

### 3.1 `.github/workflows/backend-image.yml`

- **Triggers:** push to `main` touching `backend/**` or the workflow, plus `workflow_dispatch`.
- **Runner: `ubuntu-24.04-arm`, natively.** GitHub's standard runners are "free and unlimited on public repositories", and that includes the arm64 ones (4 cores, 16 GB). So there is **no QEMU and no cross-build** — which was the risk this phase was most worried about, since emulated arm64 Java builds run 15–30 minutes.
- **Steps:**
  1. Run `./mvnw verify`. Testcontainers works: Docker is preinstalled on the arm64 runner image and `pgvector/pgvector:pg16` publishes an arm64 manifest (both verified). The **`ocr`-tagged tests actually run**, because the job installs `tesseract-ocr` and `tesseract-ocr-eng` — Ubuntu 24.04 ships the same Tesseract 5 line the runtime image installs, so they run against production's version on production's architecture. Without that install they would call `TesseractAvailable.orSkip()` and CI would report green on an untested OCR pipeline. The `eval` tests stay excluded: they spend real model quota.
  2. Build `linux/arm64` **only**. Not amd64: EC2 is arm64 and the Oracle fallback is arm64, so a second manifest costs a job and a manifest list for something nothing runs.
  3. Push to GHCR with the SHA and `main` tags, using `GITHUB_TOKEN` with `packages: write` only. The `main` tag is pushed only when the ref really is `main`, so a `workflow_dispatch` from a branch cannot move it.
  4. Print the image size and digest, into the run summary. That step is `continue-on-error`: the image is published by then, and a summary table is not a reason to fail a good run.
- **Security:** actions pinned to a full commit SHA (verified against their tags, not copied), top-level `permissions: {}` with each job asking for its own, and **no third-party actions at all** in this workflow. Plain `docker login`/`build`/`push` replaces `setup-buildx-action`, `build-push-action`, `login-action` and `metadata-action` — on a native arm64 runner they add nothing, and keeping them out means four fewer dependencies in the supply chain of the one workflow that holds a registry write token. No secret besides `GITHUB_TOKEN`.

### 3.2 `.github/workflows/ci.yml` (if it doesn't exist yet)

It did not exist — the repository had no CI at all before this phase.

On PRs to `dev` and `main` (plus `workflow_dispatch`): backend `verify` and the client's `lint`, `typecheck`, `test` and `build`, as two parallel jobs. The backend job runs on `ubuntu-24.04-arm` for the same reason the image build does — the OCR tests run a native binary, so the architecture is part of what is being tested. The client job runs on `ubuntu-latest`; a Next.js build is not architecture-sensitive.

**Playwright is deliberately excluded.** It is 604 tests across two projects and needs a running backend and a real database to mean anything. Phase 7d is the evidence: its layout-shift numbers were taken against a 40-line stub and did not survive contact with the real backend (`docs/deploy-readiness.md` section 8, "the CLS figures were taken against a stub"). Running the suite against a stub in CI would buy exactly the confidence that has already been shown to be false, so it stays a local command.

### 3.3 `deploy/docker-compose.prod.yml`

- **`backend`:**
  - image `ghcr.io/<owner>/medi-scan-backend:${TAG}`, `env_file: .env`
  - `restart: unless-stopped`
  - memory limit about 1536 MB
  - healthcheck on the **liveness** endpoint (section 4)
  - logging `json-file` with `max-size: 10m`, `max-file: 3`
  - no published ports
- **`caddy`:**
  - the official image, pinned by version (`caddy:2.11.9`)
  - ports 80 and 443, TCP. Not UDP 443: HTTP/3 would need another hole in the security group for a protocol this API does not need
  - the `Caddyfile` mounted read-only — the proxy's rules are not something the proxy should be able to rewrite
  - volumes for `/data` and `/config` (certificates persist across restarts; losing `/data` means re-issuing, and Let's Encrypt rate-limits issuance per name)
  - **no `env_file`.** Caddy gets one variable, `DOMAIN`, through `environment:`. It has no business holding the database password or the model key, and a container that cannot read a secret cannot leak one
  - same log rotation
- One internal network.
- **`mem_limit`, not `deploy.resources.limits.memory`:** `deploy` is an optional part of the Compose spec and is ignored by implementations that do not orchestrate, which is what plain `docker compose up` is.
- **`TAG` defaults to `main`** so a bare `docker compose ps`/`logs`/`config` works, while `deploy.sh` always passes an explicit commit tag — "whatever main points at now" is not something to roll back to.
- **Verified with `docker compose config`** against a dummy env file: `backend.ports` resolves to `null`, Caddy's published ports are exactly `80->80/tcp` and `443->443/tcp`, and Caddy's resolved environment contains `DOMAIN` and nothing else.

### 3.4 `deploy/Caddyfile`

- `{$DOMAIN}` with an automatic HTTPS certificate.
- Forward `/api/*` and `/actuator/health` to `backend:8080`. **Return 404 for everything else.**
- **Headers:** HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`. Remove the `Server` header. HSTS without `preload`, which is effectively irreversible and not a commitment a demo on a free subdomain should make.
- **Forwarding:** **nothing to configure, and the two halves of the original plan were mutually exclusive.** `server.forward-headers-strategy=framework` uses Spring's `ForwardedHeaderFilter`; Tomcat's internal-proxies only applies under `native`, so setting both would have been dead config implying a protection it was not giving. It turns out neither is needed: Caddy's documented default is that "for these `X-Forwarded-*` headers … the proxy will ignore their values from incoming requests, to prevent spoofing", because no proxy is trusted unless `trusted_proxies` is set — and it is not set. So Caddy sends exactly one `X-Forwarded-For` value, the real connection IP, and `IpRateLimiter`'s existing comment is correct as written. The forged-header request in section 8 is what proves it.
- **Streaming:** **no `flush_interval` at all.** Caddy already flushes immediately when the response is `Content-Type: text/event-stream`, which `ChatController` declares through `produces`. `flush_interval -1` would be worse than redundant: its documented behaviour is that it "does not cancel the request to the backend even if the client disconnects early", and cancelling a stream nobody is reading is what stops a closed tab burning model quota.
- **Request size:** `request_body { max_size 11MB }`, matching `spring.servlet.multipart.max-request-size` so the proxy and the application agree. Caddy answers `413` on `Content-Length` before any handler runs.
- **No `email` directive.** Optional for Let's Encrypt, and it is a syntax error when the variable is empty — `caddy validate` reports "wrong argument count or unexpected line ending after 'email'". Leaving it out also keeps a personal address out of a public repository.
- **`admin off`.** The admin API can reconfigure the server at runtime; nothing here uses it, and an interface nobody uses should not be listening.
- **Access logs are redacted twice.** `X-Session-Token`, `Authorization` and `Cookie` are deleted, because a token must never reach a log (CLAUDE.md rule 14); and the client IP is `ip_mask 16 32` rather than logged whole, because the application deliberately logs no IP and an access log is not a reason to start keeping identifiable data about visitors.
- **Validated, not assumed.** `caddy validate` against `caddy:2.11.9` reports `Valid configuration`, and the file is `caddy fmt` clean.

### 3.5 `deploy/setup-server.sh` (run once by me, over SSH)

Idempotent. It:
- installs Docker Engine and the compose plugin from Docker's official repository
- creates the 2 GB swap file and makes it permanent
- turns on unattended security upgrades
- creates `/opt/medi-scan` with the compose file and Caddyfile
- prints the next steps

It never asks for or writes secrets. It tells me to create `.env` by hand from `.env.production.example`.

### 3.6 `deploy/deploy.sh <tag>`

Pulls the given image tag, runs `docker compose up -d`, waits for the backend health check, prints the result, and prunes old images. Keeps the previous tag in `.deploy-state` so `deploy.sh --rollback` works.

Four properties make a failed deployment safe, and they are the reason the order of operations is what it is:

1. **Pull before switching.** A typo'd tag, an expired registry login or a network failure stops there, with the old version still serving. Verified: a rollback to a tag that does not exist in the registry exits 1 at the pull, and `docker compose ps` shows nothing was started.
2. **Record the new tag as current only after it is healthy *and* the smoke test passed,** so the state file always names a version that actually worked.
3. **Roll back on any failure** — the start, the health wait, or the smoke test — and wait for the previous tag to be healthy before reporting. If there is no previous tag (a first deployment), say so and leave the stack up to be read rather than pretending to recover.
4. **Prune untagged images only.** Never `-a`: the previous tag is the rollback target and must survive the prune that follows its own replacement.

It also reads exactly two public values out of `.env` by name (`DOMAIN`, `ALLOWED_ORIGIN`) so the smoke test knows what to call, and never prints the file. `--status`, `--no-smoke` and `--timeout` exist; `--no-smoke` is for the first deployment, before a certificate has been issued.

### 3.7 `deploy/smoke-test.sh <api-url> <site-url>`

Runs against production and prints pass or fail for each check:
1. `GET /actuator/health` returns `UP`.
2. Any other actuator path returns 404 through Caddy.
3. `GET /api/samples` returns 3 samples.
4. Create a guest session, create a report from the `lipid-panel` sample, poll to `DONE`, check the flags, then delete it. This costs 2 AI calls.
5. A CORS preflight from the site origin passes, and from another origin fails.
6. The site's response has the CSP header, and the API's has HSTS.
7. Port 8080 is not reachable from outside.
8. A chat question on the report streams events. Skip it with a flag to save quota.

### 3.8 `.env.production.example`

Every production variable, with a one-line comment each. **No values at all** — not even harmless defaults, so there is nothing to mistake for a setting that has been made. Each variable is marked `SECRET` or `public`.

**The Neon pool settings are deliberately not in it.** They are properties of the `prod` profile, with the reasoning written beside the values, because they exist to let the database fall asleep rather than to be tuned per deployment — and because `keepalive-time` is the kind of setting that must not be guessable from an env file (section 4). The example file's last section names them and points at `application.yml`.

### 3.9 Backend production config (small code and config changes)

- **Health groups.** Checked in Boot 4.1.1, and they need less than this assumed and more somewhere else:
  - The groups **already exist**. `management.endpoint.health.probes.enabled` defaults to `true` (confirmed in `spring-boot-health-4.1.1.jar`'s own configuration metadata), so `/actuator/health/liveness` is already served and holds `livenessState` alone — it does not touch the database. `prod` sets the property explicitly anyway, so a changed default cannot take the container's healthcheck with it.
  - **The real work was elsewhere.** `SecurityConfig` permitted `/actuator/health` as an *exact* path, so the liveness path answered 401 and a healthcheck on it would have failed every time. It is now permitted, and `docs/api-contract.md` 7 records it as internal and not proxied.
  - The public `/actuator/health` keeps its contract meaning: `503` if the database is down. Asserted, along with liveness excluding `db`, in `HealthEndpointTest`.
- **Retention schedule** in `prod`: hourly instead of every 15 minutes, by property, so the database isn't woken 96 times a day (section 4). `docs/dataflow.md` 9.2 says so too.
- **The `prod` profile** fails fast if any required variable is missing, naming the variable, never its value — `ProdStartupGuard`, which collects every problem and reports them together rather than one restart at a time.
- **No change** to behaviour, the API, or the contract.

### 3.10 Frontend production config

- `client/.env.example` lists `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_REPO_URL` and the feature flags.
- The CSP's `connect-src` takes the API URL from the env, as 7a built it. Check it builds correctly for a production URL.
- A note in `docs/deploy.md` on Vercel settings: root directory `client/`, Node version, production branch `main`, and preview behaviour (P8).

### 3.11 `docs/deploy.md`: the Part B runbook

**Written.** Every command in it is one that exists in the repository, checked against the scripts rather than paraphrased. Beyond the order below it also carries: an **outstanding-verification list** (section 2) naming the nine things only a real deployment can establish, none of them described as done; the Neon estimate as a **formula with its assumptions stated** and labelled arithmetic rather than a bill; the **`NEXT_PUBLIC_*` build-time trap** — those values are compiled in, so changing one in Vercel does nothing until a redeploy, and because the API origin is also compiled into the CSP's `connect-src`, a stale build blocks the right API rather than merely calling the wrong one; a **known-issues** section (including `LlmProviderGuard`'s misleading `fake` message); and a **troubleshooting table** keyed by symptom.

Step by step, with exact commands and where to click, in this order:
1. **Accounts:** GitHub (GHCR is on), Neon, Vercel, DuckDNS, and AWS last (it starts the 6-month clock).
2. **AWS safety first:** a budget alert at $1, and a check that the account is on the free plan.
3. **Neon:**
   - create the project in the region nearest the AWS region
   - set compute size to the minimum, and max autoscaling low (for example 0.25 to 0.5)
   - keep scale-to-zero on
   - run `CREATE EXTENSION IF NOT EXISTS vector;` if Flyway doesn't
   - copy the **direct** (non-pooled) connection string, ending in `sslmode=require`
4. **EC2:**
   - t4g.small, an Ubuntu LTS ARM image, 20 to 30 GB gp3 disk, an SSH key (never a password)
   - security group: 80 and 443 from anywhere, 22 from my IP only
   - attach an Elastic IP
5. **DuckDNS:** create the name and point it at the Elastic IP.
6. **Server:** SSH in, run `setup-server.sh`, create `.env` from the example with `chmod 600`, then run `deploy.sh <sha>`.
7. **Google console:** add the Vercel URL (and the custom domain, if any) to the authorized JavaScript origins.
8. **Vercel:** import the repo, set the env vars, and deploy `main`.
9. **Merge:** I merge `dev` → `main` through a PR. Actions builds the image, and Vercel deploys.
10. **Smoke test** (3.7), then sign in once and set my Google `sub` in `ADMIN_GOOGLE_SUBS` if it isn't set yet, then redeploy.
11. **After launch:**
    - **Watch for the first week:** the AWS bill, Neon compute-hours, the Gemini daily cap, and the server memory (`docker stats`, `free -h`).
    - **Routine update:** merge to `main`, then on the server `deploy.sh <new sha>`.
    - **Rollback:** `deploy.sh --rollback`.
    - **Rotating the JWT key:** follow contract 2.8.
    - **Moving to Oracle Cloud** when the AWS credits end: the same steps with Oracle's ARM VM and its firewall rules. Note the differences.

---

## 4. Keeping Neon asleep (P4)

Neon free: 100 compute-hours a month, scale-to-zero after 5 minutes idle. Anything that touches the database every few minutes keeps it awake all month.

- **HikariCP** (property names and defaults checked against HikariCP 7.0.2, the version Boot 4.1.1 brings in — **three of its defaults are the opposite of what this needs**):
  - `minimum-idle: 0`. The default is *`maximumPoolSize`*, which makes a fixed-size pool that never retires anything — and it also silently disables the next setting, because HikariCP applies `idleTimeout` "only when minimumIdle is less than maximumPoolSize".
  - `idle-timeout: 120000`, under Neon's 5-minute window. Default 600000.
  - `max-lifetime: 900000`, under Neon's limits.
  - `maximum-pool-size: 5`. Default 10.
  - **`keepalive-time: 0`, which is not a no-op.** "No keepalive query" was written here as though it were the default; it is not. HikariCP's default is **120000** — every idle connection is pinged with `isValid()` every two minutes, which resets Neon's idle clock forever and means the compute never suspends. This was caught by `ProdProfileTest` failing on its first run, and it is the single setting on this list that would have quietly cost the whole free plan.
  - `connection-timeout: 15000`, long enough for a cold start.
  - **Tested by binding, not by reading.** `spring.datasource.hikari.*` ignores keys it does not recognise, so a misspelled property name leaves the default in place and no amount of reading the YAML would notice. `ProdProfileTest` binds the file's own values onto a real `HikariDataSource` and asserts the result.
- **Docker healthcheck:** uses liveness, which doesn't touch the database (3.9). **A liveness health group is necessary and was not sufficient**, and this is the finding of the phase. Two things were in the way, both found by running the real image with the database stopped rather than by reading code:
  - **The healthcheck could never have passed at all.** It ran `exec 3<>/dev/tcp/...` under `/bin/sh`, and `/bin/sh` in `eclipse-temurin:21-jre-noble` is dash, which has no `/dev/tcp`. Verified: `sh: 1: cannot create /dev/tcp/127.0.0.1/8080: Directory nonexistent`, exit 2. Every container would have reported unhealthy for ever, and `deploy.sh` would have waited for a health that never came. It runs under `/bin/bash` now, which is already in the image.
  - **The query was in the filter chain, not in the endpoint.** `GuestAuthFilter` called `SessionService.findActive` on every request with no bearer token — token or not. That method short-circuits a null token, but it is `@Transactional`, so the proxy had already opened a transaction and taken a pooled connection before the short-circuit ran. So the healthcheck took a database connection every 30 seconds whatever the health group contained: 2,880 wake-ups a day, about 180 compute-hours a month, the exact failure P4 exists to prevent. It now resolves a token only when one was sent, which is behaviour-identical for callers. The same bug also meant `GET /actuator/health` answered `401 AUTH_REQUIRED` instead of the contract's `503 DOWN` when the database was unreachable.
  - **Both are tested.** `GuestAuthFilterTest` asserts the liveness request takes **zero** pooled connections — counting connections rather than statements, because no SQL ever ran and a statement count called this free. Reverting the filter fix turns that assertion into `expected: 0 but was: 1`.
- **Scheduled jobs:**
  - retention runs hourly in `prod`
  - daily jobs stay daily
  - nothing else polls the database
- **Startup indexing** (Phase 5) runs once per start. Fine.
- **Real visits** wake it, which is the intended use. The frontend's "starting up" banner covers the cold start.
- **Estimate in `docs/deploy.md`:** with hourly jobs, about 24 short wakes a day. Show the compute-hour estimate with the formula, and how to check actual usage in the Neon console.

---

## 5. Hardening checklist (in `SECURITY.md`, verified in Part B)

- SSH: key only, port 22 limited to my IP, no root login with a password.
- Automatic security updates are on.
- Only ports 80 and 443 are open. The backend port is not published.
- `.env` is owner-readable only, never in git, never printed by any script.
- The image runs the app as a non-root user. Check the Dockerfile from Phase 1 and fix it if needed.
- Logs: rotation on, no report content (already tested), no tokens.
- **Production CORS:** the Vercel URL only. Previews only if P8 allows them.
- **CSP:** the production build has the nonce CSP. No `unsafe-eval`.
- **Secrets are new for production:** JWT keys, the Gemini key (a separate key from development if possible), Neon credentials.
- **Rate limits and the daily cap** use production values.
- **Admin:** only my `sub`.

---

## 6. Costs to watch (in `docs/deploy.md`)

| Item | Free limit | Where to check |
|---|---|---|
| AWS credits | $100 at sign-up (up to $200), plan ends after 6 months or when credits run out | Billing console, the $1 budget alert |
| t4g.small, public IPv4, EBS | Paid from credits | Cost Explorer after a few days |
| Neon | 100 compute-hours a month, 1 GB storage | Neon console usage page |
| Vercel Hobby | 100 GB transfer, 1M function calls, personal use | Vercel usage page |
| Gemini | Free-tier daily limits per model | AI Studio. The app's own cap stops it first |
| GHCR | Free for public images | GitHub packages page |

Check the current numbers when doing Part B. Free tiers change.

---

## 7. README (part of Part A)

The README is what most people read. It contains:
1. a one-line description, the live link, a demo video link, and 3 or 4 screenshots (from the 7d visual review)
2. what it does and what it doesn't ("not medical advice")
3. an architecture diagram (from `docs/dataflow.md`)
4. the key design decisions, short (from `projects-medi-scan.md` in my portfolio knowledge base, kept in sync)
5. **evaluation results** with the real baseline numbers, and how to run the evaluation
6. privacy and security summary, linking `SECURITY.md`
7. tech stack, and how to run it locally (Docker Compose, env vars, the fake LLM provider)
8. known limits (free tiers, cold starts, English only, address masking)
9. a note that it was designed by me and built phase by phase with Claude Code, with the design docs in `docs/`

**Visibility:** keep internal-only files out of the public repo as I've set them up (`backend/CLAUDE.md` stays ignored). Ask me before changing what is public.

---

## 8. Tests and checks (Part A)

1. CI workflows pass on a test branch (they run on PRs to `dev`, so open a draft PR **only when I ask**, or show me a local `act` dry run if available).
2. `docker compose -f deploy/docker-compose.prod.yml config` validates with a dummy `.env`.
3. **A local production-like run.** Done, on the real `prod` profile, with a local Caddy on `localhost` (its own CA) and a Postgres container on the compose network standing in for Neon. **A local registry** was added so `deploy.sh` could pull rather than being given a `--no-pull` flag that would weaken the guarantee it exists to provide. Results:
   - **Rollback after a failed health check** — a deployment whose container runs but whose healthcheck can never pass: compose reported `dependency failed to start: container medi-scan-backend-1 is unhealthy`, `deploy.sh` rolled back, and the previous tag came back healthy. The state file was left naming the old tag, because it is the one running.
   - **Rollback after a failed smoke test** — a version that came up *healthy* but was not the application: the health gate passed, the smoke test failed, and the rollback ran. This is the case a health check alone cannot catch.
   - **The rollback target survived.** All five pushed tags were still present after the prune, because it is `docker image prune -f` and never `-a`.
   - **SSE is not buffered by Caddy.** Events emitted one second apart arrived one second apart through the proxy (timestamps 1s apart, `done` last), where buffering would have delivered them in one batch at the end. **And a client disconnect reaches the upstream:** aborting the client after ~3 s logged `CLIENT_DISCONNECTED after 2 events` — the property `flush_interval -1` would have suppressed.
   - **The 11 MB limit works, at the proxy.** A 12 MB body got `413`; a 10 MB body and a small body both reached the application (both `429`, the rate limit being already spent). The contrast is the evidence: the big one never reached the app.
   - **Other actuator paths are blocked.** `/actuator`, `/env`, `/beans`, `/metrics`, `/health/liveness`, `/health/readiness` and `/` all return `404` at Caddy.
   - **A forged `X-Forwarded-For` is ignored.** Six `POST /api/sessions` through Caddy, each claiming a different client IP, against a limit of three an hour: `201, 201, 201, 429, 429, 429`. If the header had been trusted, every request would have had its own bucket and all six would have been `201`.
   - **The backend is not reachable directly.** `http://localhost:8080` from the host fails to connect (curl exit 7); only Caddy publishes ports.
4. `smoke-test.sh` against that local stack: **8 passed, 1 failed** — the failure being the site's CSP, which cannot pass with no frontend deployed. Pointed at a real local production build of the frontend, that check passes too.
5. **The Hikari settings let the pool empty.** Against the local Postgres, `pg_stat_activity` went from 2 connections to **0 after ~109 s** of idle (idle-timeout 120 s, housekeeper every 30 s) and **stayed at 0 across a further 120 s** while the container remained `healthy` and four healthchecks exited 0. That is the mechanism working: the healthcheck generates no database activity. **It is not a measurement of Neon** — scale-to-zero timing, suspension and billing are Neon's behaviour and are only observable in Part B against the real thing.
6. `shellcheck` on every script: clean, no findings.

---

## 9. Docs to update (first, before code)

1. **`docs/plan.md`:**
   - section 11: the final deployment design (P1 to P9)
   - section 14: Phase 8 as current
   - section 10: the production variables
2. **`SECURITY.md`:** section 5.
3. **`docs/deploy.md`:** new (3.11).
4. **`docs/deploy-readiness.md`:** link to `docs/deploy.md`, and the blocker status.
5. **`backend/CLAUDE.md`** (on disk only, never committed): the health groups and the `prod` retention schedule.

---

## 10. Done checklist

**Part A (this branch):**
1. All files in section 3, the README, and the docs. CI is green.
2. The local production-like run and `smoke-test.sh` pass.
3. Nothing deployed, no account created, no secret written anywhere.

**Part B (later, me):**
1. Every blocker in section 1 is cleared.
2. The runbook is followed. `smoke-test.sh` passes against production.
3. The hardening checklist is verified.
4. The first week of cost checks is done.
5. The live link is in the README and in my portfolio knowledge base.

---

## 11. Open items for the final report (Part A)

- The GitHub runner used for ARM, the build time, and the image size.
- The Caddy SSE setting that worked.
- The Neon compute-hour estimate.
- Anything in the Phase 1 Dockerfile that changed (non-root user, layers).
- What's still blocking Part B.