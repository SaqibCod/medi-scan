# Deploying Medi-Scan (Phase 8, Part B)

The runbook for taking Medi-Scan live. Every command here is one that exists in the
repository today; the design and the reasons behind it are `docs/plan.md` section
11, and the low-level design is `docs/phase-8-lld.md`.

**Nothing in this document has been run.** Part A prepared and tested the
repository against a local production-like stack. No account exists, no server
exists, and no service has been contacted. Section 2 lists exactly what is still
unverified, and it is longer than it looks — read it before you start, not after.

**Target, and what it costs:** Vercel for the frontend (free), one AWS EC2
`t4g.small` behind Caddy for the backend (AWS credits), Neon for Postgres (free).
Running cost $0 while the credits last.

---

## 1. Before you start: the blockers

`docs/deploy-readiness.md` is the authority. As of the end of Part A:

| | Blocker | State |
|---|---|---|
| 1 | **Biomarker pages reviewed** | **Cleared — 21 of 21**, by Saqib on 2026-11-30. Production chat serves only reviewed pages, so the index will now have content. Note what has *not* happened: nothing is embedded yet. The first start with `rag.require-reviewed` on indexes all 21 and spends embedding calls against the daily cap, so expect that on the first deployment. |
| 2 | Privacy page placeholders | Clear. Re-confirm the "last updated" date is still honest and the contact address is one you read. |
| 3 | Evaluation baselines | Clear — extraction, the OCR gate and chat all met their limits. |
| 4 | README | Done in Part A. The live link and the screenshots are placeholders for you to fill once this runbook has been followed. |

Two more things that are not blockers but that you should know are open: the NVDA
screen-reader walkthrough is 0 of 11 performed, and `/reports` scored CLS 0.0959
against a real backend (just under the 0.1 target, ten times its stub figure) and
was carried into this phase to diagnose against the real stack.

---

## 2. What Part B has to prove

Part A tested what can be tested on a laptop. These are the things that only a real
deployment can establish, and **none of them is verified**. Treat this as the
acceptance list for Part B rather than a formality.

| | Why it could not be tested in Part A |
|---|---|
| **Neon's scale-to-zero and billing** | The local run used a Postgres container. It showed the connection pool empties and the healthcheck opens no connections — the *mechanism* — but suspension timing, compute-hour consumption and the bill are Neon's behaviour. Section 11's estimate is arithmetic, not a measurement. |
| **Let's Encrypt certificate issuance** | The local Caddy issued its own certificate from its internal CA. The ACME flow, the HTTP-01 challenge over port 80, and renewal have never run. |
| **`setup-server.sh`** | Never executed anywhere. It installs packages and writes to `/opt` on a Linux host; it is shellcheck-clean and syntax-checked, and that is all that can be said for it. |
| **The application's own chat streaming** | The SSE test used a controlled event source behind the real proxy configuration. It proves Caddy streams and propagates disconnects; it does not prove the chat pipeline's own tokens, sentence gate or number guard over the wire. |
| **Real analysis end to end** | No model key was used in the deployment test, so what was shown is that a report fails gracefully with `LLM_UNAVAILABLE`. A report reaching `DONE` through the deployed stack is unproven. |
| **OCR time per page on the real box** | 0.7–1.3 s locally. The figure that matters is the 2-vCPU, 2 GB container's, against the 150 s per-report budget. Phase 8 was supposed to measure this first — do it (section 10). |
| **The container memory limit** | `mem_limit: 1536m` resolves in `docker compose config`; the actual cgroup limit under an OCR spike was never observed. |
| **Caddy's log redaction** | The configuration is valid and the filters are accepted, but no emitted log line was inspected to confirm a masked IP and absent credential headers. |
| **Both CI workflows** | Never executed. They fire on pull requests and on pushes to `main`, and nothing has been pushed. The first run is the first test. |

---

## 3. Accounts, in this order

The order matters because of the last one.

1. **GitHub** — you have it. Make sure Actions is enabled and that the repository is
   public if you want the container image to be public (a public image is one fewer
   credential on the server).
2. **Neon** — <https://neon.tech>, free plan.
3. **Vercel** — <https://vercel.com>, Hobby plan. Sign in with GitHub.
4. **DuckDNS** — <https://duckdns.org>, sign in with any provider it offers.
5. **AWS — last.** Creating the account starts the clock on the free-plan credits
   (about six months, or until they run out). Everything above is independent of
   AWS, so do it all first and open AWS only when you are ready to deploy on the
   same day.

---

## 4. AWS safety first

Before launching anything:

1. **Billing alerts on.** Billing console → *Billing preferences* → turn on
   *Receive AWS Free Tier alerts* and *Receive Billing alerts*, with your email.
2. **A budget at $1.** Billing console → *Budgets* → *Create budget* → Cost budget →
   monthly, fixed, **$1.00**, alert at 100% of actual spend to your email. One
   dollar, not ten: the point is to hear about the first cent you did not expect,
   because on this plan everything should be drawing from credits.
3. **Check what plan you are on.** Billing console → *Free tier* shows the credits
   and the expiry date. Write that date down somewhere you will see it — section 13
   is what to do when it arrives.
4. **Region:** pick one close to you and use it for *everything*, including Neon.
   Cross-region traffic between EC2 and the database is both slower and billable.

---

## 5. Neon

1. **Create a project** in the region nearest your chosen AWS region. Postgres 16.
2. **Pin the compute small.** Project → *Settings* → *Compute*:
   - autoscaling **minimum 0.25 CU**
   - autoscaling **maximum 0.5 CU** — the default maximum is 2 CU, and on a free
     plan with 100 compute-hours a month one burst at 2 CU costs eight times the
     minimum rate for that period
   - **scale to zero: on.** On the free plan it is on and cannot be disabled, which
     is what the whole configuration in section 11 is built around.
3. **Enable pgvector.** The Flyway baseline migration runs
   `CREATE EXTENSION IF NOT EXISTS vector`, so this usually happens by itself on the
   first deployment. If the role lacks permission, run it yourself in the Neon SQL
   editor:
   ```sql
   CREATE EXTENSION IF NOT EXISTS vector;
   SELECT extname, extversion FROM pg_extension WHERE extname = 'vector';
   ```
   The extension is installed **per database**, so run it in the one the app uses.
4. **Copy the direct connection string, not the pooled one.** The pooled host has
   `-pooler` in it; you do not want that. Flyway runs schema migrations, which
   Neon's own documentation lists as direct-connection work, and the app's pool
   peaks at five connections, so PgBouncer buys nothing here.
5. **Convert it to a JDBC URL.** Neon gives you a `postgresql://` string with the
   credentials inline. The backend wants them separately:

   | Neon gives you | Goes into `.env` as |
   |---|---|
   | `postgresql://USER:PASSWORD@ep-xxx.REGION.aws.neon.tech/mediscan?sslmode=require` | |
   | the host, database and `sslmode` | `DATABASE_URL=jdbc:postgresql://ep-xxx.REGION.aws.neon.tech/mediscan?sslmode=require` |
   | `USER` | `DATABASE_USER=` |
   | `PASSWORD` | `DATABASE_PASSWORD=` |

   Keep `?sslmode=require`. Drop `channel_binding`, which is a libpq option the JDBC
   driver does not take.

---

## 6. EC2

1. **Launch an instance:**
   - **Name:** `medi-scan`
   - **AMI:** Ubuntu Server LTS, **64-bit (Arm)** — the architecture matters, the
     image is `linux/arm64` only
   - **Type:** `t4g.small` (2 vCPU, 2 GB)
   - **Key pair:** create one, download the `.pem`, `chmod 400` it. No password login.
   - **Storage:** 20–30 GB `gp3`
2. **Security group** — three rules, and no others:

   | Type | Port | Source |
   |---|---|---|
   | HTTP | 80 | `0.0.0.0/0` (and `::/0`) |
   | HTTPS | 443 | `0.0.0.0/0` (and `::/0`) |
   | SSH | 22 | **My IP** |

   Port 80 is not optional: it is how Let's Encrypt's HTTP-01 challenge reaches
   Caddy and how a plain-HTTP visitor gets redirected. Nothing opens 8080 — the
   backend container publishes no port at all.
3. **Allocate an Elastic IP and associate it** with the instance. A public IPv4
   address is billed either way now, and Caddy's certificate needs an address that
   does not change on restart.
4. **Check you can get in:**
   ```bash
   ssh -i medi-scan.pem ubuntu@<elastic-ip>
   ```

---

## 7. DuckDNS

1. Pick a subdomain, e.g. `medi-scan-api`, giving `medi-scan-api.duckdns.org`.
2. Set its IP to the Elastic IP, and **confirm it resolves before you deploy** —
   Caddy asks for a certificate on startup and a name that does not resolve yet
   spends an issuance attempt against Let's Encrypt's rate limit:
   ```bash
   dig +short medi-scan-api.duckdns.org    # must print the Elastic IP
   ```

---

## 8. The server

From your machine, copy the deploy directory and the env example up:

```bash
scp -i medi-scan.pem -r deploy ubuntu@<elastic-ip>:~/deploy
scp -i medi-scan.pem .env.production.example ubuntu@<elastic-ip>:~/
```

Then, on the box:

```bash
ssh -i medi-scan.pem ubuntu@<elastic-ip>

cd ~/deploy
sudo ./setup-server.sh
```

That installs Docker Engine and the compose plugin from Docker's own repository,
creates a 2 GB swap file and makes it permanent, turns on unattended security
upgrades, and copies the compose file, the Caddyfile and the two scripts into
`/opt/medi-scan`. It is idempotent — run it again after a reboot or a half-finished
attempt. **It writes no secrets and asks for none.**

You will need to log out and back in before `docker` works without `sudo`.

### The environment file

This is the only part nobody can do for you.

```bash
sudo cp ~/.env.production.example /opt/medi-scan/.env
sudo chmod 600 /opt/medi-scan/.env
sudo nano /opt/medi-scan/.env
```

Every entry in that file is marked `SECRET` or `public` with a comment saying what
it is for. The ones that must be right or the application will refuse to start:

| | |
|---|---|
| `SPRING_PROFILES_ACTIVE` | `prod` |
| `DOMAIN` | your DuckDNS name, e.g. `medi-scan-api.duckdns.org` |
| `DATABASE_URL`, `DATABASE_USER`, `DATABASE_PASSWORD` | from section 5. Startup fails if the URL still points at localhost. |
| `LLM_PROVIDER` | `gemini`. **Not `fake`** — that provider is on the test classpath only and the image has no bean for it. |
| `GEMINI_API_KEY` | a key issued for production |
| `ALLOWED_ORIGIN` | your Vercel URL, exactly one origin, **https**, no trailing slash. Startup fails otherwise. |
| `GOOGLE_CLIENT_ID` | the same client id the frontend uses |
| `JWT_SIGNING_KEYS`, `JWT_CURRENT_KID` | generated **for production**, never a development key: `openssl rand -base64 32` |
| `RAG_REQUIRE_REVIEWED` | `true` |

`ADMIN_GOOGLE_SUBS` is legitimately blank for now — you cannot know your Google
`sub` until you have signed in once. The application logs a warning and starts.
Section 10 fills it in.

The `prod` profile refuses to start if any of the above is missing, and it reports
**every** problem at once, naming the variable and never its value. If it will not
start, read that message first; it is designed to be the whole answer.

### The first deployment

The image has to exist before the server can pull it, so do section 9 first if
Actions has not run yet. Then:

```bash
cd /opt/medi-scan
./deploy.sh --no-smoke <git-sha>
```

`--no-smoke` on the **first** deployment only. The smoke test calls the API over
HTTPS, and Caddy will not have a certificate until the first request has driven the
ACME flow. There is also nothing to roll back to yet, so a failing smoke test would
have nowhere to go.

Watch Caddy get its certificate:

```bash
docker compose -f /opt/medi-scan/docker-compose.prod.yml logs -f caddy
```

Then confirm the stack by hand:

```bash
curl -i https://medi-scan-api.duckdns.org/actuator/health
# 200, {"groups":["liveness","readiness"],"status":"UP"}
```

---

## 9. The image

The server pulls; it never builds. Building Java on a 2 GB box can freeze it.

The image is published by `.github/workflows/backend-image.yml` on a push to `main`
that touches `backend/**`, and on a manual run. It builds natively for
`linux/arm64` on a free `ubuntu-24.04-arm` runner, runs `./mvnw verify` first, and
publishes nothing if the tests fail.

1. **Merge `dev` → `main` through a pull request.** `ci.yml` runs on the PR;
   `backend-image.yml` runs on the merge.
2. **Read the run summary.** It prints the tag, the platform, the uncompressed size
   and the digest, and the `deploy.sh` command to use.
3. **Check the package is public** (if your repository is): GitHub → *Packages* →
   `medi-scan-backend` → *Package settings*. A public package needs no credential on
   the server. If it is private, you must `docker login ghcr.io` on the box with a
   read-only token, which is one more secret to look after.

To publish without a code change, run the workflow manually: Actions →
*Backend image* → *Run workflow*.

---

## 10. Google, Vercel, and the admin account

### Google console

The OAuth **web** client the frontend and backend share: Google Cloud console →
*APIs & Services* → *Credentials* → your OAuth 2.0 Client ID → **Authorised
JavaScript origins** → add your Vercel URL (and the custom domain, if you add one
later). No redirect URI and no client secret — this is the ID-token flow, which
happens entirely in the page.

Miss this and sign-in fails **silently** in the browser, with nothing useful in the
console. It is the single most common way this goes wrong.

### Vercel

Import the repository, then set:

| Setting | Value |
|---|---|
| Framework preset | Next.js |
| **Root directory** | `client` |
| Production branch | `main` |
| **Ignored build step** | *Only build production* |

*Only build production* is deliberate (decision P8). Every preview deployment gets
its own origin, `ALLOWED_ORIGIN` is a single exact value and the contract forbids
wildcards, so an interactive preview cannot talk to the production API without
widening CORS. A preview that cannot reach the API tells you nothing that
`ci.yml`'s `npm run build` has not already told you. The in-repo equivalent, if you
prefer it visible in git, is `ignoreCommand` in a `client/vercel.json`.

Environment variables, Production scope:

| | |
|---|---|
| `NEXT_PUBLIC_API_URL` | `https://medi-scan-api.duckdns.org` — **https**, no trailing slash |
| `NEXT_PUBLIC_SITE_URL` | your Vercel URL. Unset, `sitemap.xml` comes out empty |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | the same client id as the backend |
| `NEXT_PUBLIC_FEATURE_OCR` | `true` |
| `NEXT_PUBLIC_FEATURE_SIGNIN` | `true` |
| `NEXT_PUBLIC_REPO_URL` | optional; the footer's GitHub link is hidden without it |

> **`NEXT_PUBLIC_*` values are compiled into the build, not read at runtime.**
> Changing one in the Vercel dashboard does nothing to the deployed site until you
> **redeploy**. This was observed, not assumed: a production build served the API
> origin it was *built* with even when the running process was given a different
> value. It matters most for `NEXT_PUBLIC_API_URL`, because that origin is also
> compiled into the Content Security Policy's `connect-src` — so a stale build does
> not merely call the wrong API, it blocks the right one. After changing any of
> these: Vercel → *Deployments* → latest → *Redeploy*.

`ALLOWED_ORIGIN` on the server must match the Vercel URL exactly. If you change one,
change the other and restart the backend.

### Your admin account

1. Sign in to the deployed site once with Google.
2. Find your `sub`: it is in the ID token. The simplest route is the backend log
   line for the sign-in, or decode the token in the browser's devtools. It is a
   long numeric string.
3. Put it in `/opt/medi-scan/.env` as `ADMIN_GOOGLE_SUBS`, then restart:
   ```bash
   cd /opt/medi-scan && ./deploy.sh --no-smoke <same-git-sha>
   ```
   The role is recomputed from that list on every sign-in **and** every refresh, so
   it takes effect within one access-token lifetime without signing out.

### Measure OCR on the real box

Still outstanding from Phase 4 and listed in section 2. Upload a photo of a report
and read the log line:

```bash
docker compose -f /opt/medi-scan/docker-compose.prod.yml logs backend | grep "ocr page done"
```

It prints the per-page duration. Compare it against the 150 s per-report budget. If
a page takes more than a few seconds here, OCR on a 2-vCPU box is the constraint
and `ocr.max-pages` is the knob.

---

## 11. The smoke test

```bash
cd /opt/medi-scan

# the full set; the report check spends 2 model calls and the chat check 2 more
./smoke-test.sh https://medi-scan-api.duckdns.org https://<your-site>.vercel.app

# without spending model calls
./smoke-test.sh --skip-ai https://medi-scan-api.duckdns.org https://<your-site>.vercel.app
```

It prints one line per check and exits non-zero if any fails. What it covers:
health reports `UP`; every other actuator path returns 404 through the proxy;
`/api/samples` returns three samples; the API sends HSTS and does not advertise its
server software; the site sends a CSP; a preflight from your origin is allowed and
one from another origin is refused; port 8080 is not reachable; and — unless you
skip it — a sample report processes to `DONE` with flags computed, chat streams to a
`done` event, and the report deletes.

Three outcomes, not two: a check that *cannot be judged* reports `SKIP` or an
explicit "no response" failure rather than passing by default. A green line here
means something answered correctly, not merely that nothing objected.

`deploy.sh` runs this automatically with `--skip-ai` on every deployment after the
first, and **rolls back if it fails**.

---

## 12. Routine operations

```bash
cd /opt/medi-scan

./deploy.sh <git-sha>        # deploy: pulls first, waits for health, smoke tests, rolls back on failure
./deploy.sh --status         # what is running, and what a rollback would use
./deploy.sh --rollback       # back to the previous tag
./deploy.sh --timeout 300 <git-sha>   # a slower box or a cold database

docker compose -f docker-compose.prod.yml logs -f backend
docker compose -f docker-compose.prod.yml ps
docker stats --no-stream
free -h
```

**Why a failed deployment is safe.** `deploy.sh` pulls the new image before it
touches the running stack, so a bad tag or an expired login changes nothing. It
records the new tag as current only after the stack is healthy *and* the smoke test
has passed, so the state file always names a version that worked. On failure it
restores the previous tag and waits for *that* to be healthy before exiting
non-zero. And it prunes only untagged images — never `-a` — so the rollback target
survives the prune that follows its own replacement.

Both failure paths were exercised locally in Part A: a version whose health check
could never pass, and a version that came up healthy but failed the smoke test.
Both rolled back.

**Reloading the Caddyfile** after an edit, without dropping connections:

```bash
docker compose -f docker-compose.prod.yml exec caddy \
  caddy reload --config /etc/caddy/Caddyfile
```

**Rotating the JWT signing key** — the procedure is `docs/dataflow.md` 3.7: add the
new key to `JWT_SIGNING_KEYS`, make it `JWT_CURRENT_KID`, redeploy, keep the old key
listed for at least one access-token lifetime (15 minutes), then remove it. Nobody
is signed out: refresh tokens are random values checked against the database and do
not depend on the signing key.

---

## 13. Keeping Neon asleep, and the compute-hour estimate

Neon's free plan allows **100 compute-hours per project per month** and suspends the
compute after **5 minutes** of inactivity. That suspension is not a nuisance to work
around — it is the only reason this runs at $0, and everything below protects it.

What the application does about it, all of it verified locally as *mechanism* in
Part A:

- **The connection pool empties.** `minimum-idle: 0`, a 2-minute idle timeout, no
  keepalive. Against a local Postgres the pool went from 2 connections to 0 after
  ~109 s idle and stayed there.
- **The container healthcheck does not touch the database.** It calls
  `/actuator/health/liveness`, which reports the application's own state. Across a
  two-minute idle window with four healthchecks passing, the database had **zero**
  connections.
- **Retention runs hourly in `prod`,** not every 15 minutes.
- **Nothing else polls.** Two scheduled jobs exist: the hourly sweep and one daily
  job at 04:00 UTC.

### The estimate

> **This is arithmetic from Neon's published behaviour, not a measurement, and not
> a bill.** Nothing has been deployed. Check the real figure in the Neon console
> during the first week (section 14) and trust that over this table.

```
CU-hours per month  =  CU × ( W × T + V ) × D

  CU  compute size in compute units            assumed 0.25, the free-plan minimum
  W   timer-driven wake-ups per day            24, the hourly retention sweep
  T   billed active time per wake, in hours    5/60 = 0.0833, the idle window
  V   visitor-driven active hours per day      varies
  D   days in the month                        30
```

**Stated assumptions**, because the number is only as good as these: billing is by
active time and a wake keeps the compute up for the whole 5-minute idle window
before it suspends; the compute never autoscales above the 0.25 CU minimum, which a
five-connection workload should not; each sweep is a handful of `DELETE`s lasting
far less than the window, so the window dominates; and the daily job falls inside
one of the 24 hourly wakes rather than adding a 25th.

| Scenario | W | Active h/day | CU-hours/month | |
|---|---:|---:|---:|---|
| **Hourly sweep, no visitors** | 24 | 2.0 | **15** | the configuration as shipped |
| 15-minute sweep (the base default) | 96 | 8.0 | **60** | 60% of the plan on housekeeping |
| Anything under 5 minutes, or a database-backed healthcheck every 30 s | — | 24 | **180** | never sleeps; exceeds the plan |

So the shipped configuration spends about **15 of the 100** compute-hours a month on
housekeeping, leaving ~85 — which at 0.25 CU is ~340 active-hours, or roughly 130
isolated visits a day, each costing at most one 5-minute window. The third row is
what the deployment would have cost before Part A fixed the healthcheck, and it is
the reason that fix exists.

**Also on the free plan:** 1 GB of storage per project and 5 GB of egress a month.
Neither is near a concern for this workload, but both are in the same usage page.

---

## 14. Costs to watch, and the first week

Free tiers change. Check the current numbers rather than trusting this table.

| Item | Free allowance | Where to look |
|---|---|---|
| AWS credits | $100 at sign-up (up to $200), about six months | Billing console; the $1 budget alert from section 4 |
| `t4g.small`, Elastic IP, EBS | drawn from credits | Cost Explorer, after a few days of data |
| Neon | 100 compute-hours/month, 1 GB storage, 5 GB egress | Neon console → *Usage* |
| Vercel Hobby | 100 GB transfer, personal use only | Vercel → *Usage* |
| Gemini | free-tier daily limits per model | AI Studio. The app's own daily cap stops it first |
| GHCR | free for public packages | GitHub → *Packages* |

**Watch these four for the first week:**

1. **The AWS bill** — anything above $0 against credits means something is
   misconfigured.
2. **Neon compute-hours** — compare against the 15/month estimate above. A number
   far higher means something is waking the database; the first suspects are a new
   scheduled job and an uptime monitor you forgot you pointed at it.
3. **The Gemini daily cap** — the admin dashboard shows usage against
   `GLOBAL_DAILY_LLM_CALLS`.
4. **Memory** — `docker stats --no-stream` and `free -h`, especially after a photo
   upload. The container limit is 1.5 GB with a 2 GB swap file behind it.

**When the AWS credits run out**, move to Oracle Cloud Always Free (Ampere ARM).
The image is already `linux/arm64` and the compose file is unchanged; what changes
is the DNS record, the firewall rules (Oracle uses both a security list *and*
`iptables` on the instance — the second one catches people out), and the `.env`.

---

## 15. Hardening checklist

To verify **on the real box**, after deploying. Nothing here is ticked, because
nothing here has been checked.

- [ ] SSH is key-only; password and root login refused
      (`sudo sshd -T | grep -E 'passwordauthentication|permitrootlogin'`)
- [ ] Port 22 is restricted to your IP in the security group
- [ ] Only 80 and 443 are open; `nmap` or `curl http://<ip>:8080` from elsewhere
      finds nothing
- [ ] `docker compose ps` shows published ports on `caddy` only
- [ ] Unattended upgrades are active (`systemctl status unattended-upgrades`)
- [ ] `/opt/medi-scan/.env` is mode 600 and owned by root (`deploy.sh` warns if not)
- [ ] The container runs as a non-root user
      (`docker compose exec backend id` → `uid=1001(medi)`)
- [ ] Log rotation is in effect (`docker inspect` shows `max-size` 10m, `max-file` 3)
- [ ] A Caddy access log line shows a **masked** client IP and no `Authorization`,
      `X-Session-Token` or `Cookie`
- [ ] No report content, OCR text, chat text or token appears in
      `docker compose logs backend`
- [ ] `ALLOWED_ORIGIN` is the Vercel URL only, and a preflight from anywhere else is
      refused (the smoke test covers this)
- [ ] The site's CSP has no `unsafe-eval` (`curl -sI <site> | grep -i content-security`)
- [ ] Production secrets are new: JWT keys, the Gemini key, Neon credentials
- [ ] `ADMIN_GOOGLE_SUBS` contains your `sub` and nobody else's
- [ ] A `USER` account gets 403 on `/api/admin/stats`, and a guest gets 401
- [ ] TLS: `https://` works, `http://` redirects, and HSTS is present

---

## 16. Known issues

Small things that are true today and worth not rediscovering.

- **`LlmProviderGuard`'s message is misleading about `fake`.** It says the fake
  provider is "accepted only under the 'local' or 'test' profiles", which is true of
  the guard but not of the application: `FakeLlmProvider` lives on the test
  classpath, so the built image has no bean for it and `LLM_PROVIDER=fake` fails at
  startup with "required a bean of type 'LlmProvider'" rather than the guard's clean
  message. Harmless in production, where the provider is `gemini`. Left alone
  deliberately in Part A rather than changed without being asked.
- **`/actuator/health` returns a `groups` field** that the contract did not show
  until Phase 8. Nothing changed in the response; the document was incomplete. The
  client reads `status` only.
- **`deploy.sh` cannot deploy a locally-built image.** It always pulls, by design,
  so the image must exist in a registry first. Part A tested it against a local
  registry rather than adding a flag that would weaken the guarantee.
- **`chmod 600` does not stick on a Windows checkout,** so `deploy.sh`'s permission
  warning fires when the scripts are run from one. On the server it behaves.

---

## 17. If it will not start

| Symptom | Where to look |
|---|---|
| The backend exits immediately, naming variables | The `prod` startup guard. It lists every missing or wrong variable at once; fix them all and redeploy. |
| `required a bean of type 'LlmProvider'` | `LLM_PROVIDER` is `fake`. Set it to `gemini`. |
| Caddy loops on certificate errors | DNS is not pointing at this box yet, or port 80 is closed. `dig +short <domain>` and check the security group. Let's Encrypt rate-limits failures, so fix DNS before retrying. |
| The site loads but every API call fails | `ALLOWED_ORIGIN` does not match the site's origin exactly, or `NEXT_PUBLIC_API_URL` is stale — remember it is compiled in, so redeploy Vercel. Check the browser console for a CSP violation, which looks different from a CORS error. |
| Sign-in does nothing, no error | The Vercel origin is not in the Google client's authorised JavaScript origins. |
| Reports fail with `LLM_UNAVAILABLE` | The model key, the daily cap, or the provider having a bad day. The admin dashboard shows the cap; the logs show the provider's status. |
| Reports fail with `CAPACITY` | The daily cap is spent. It resets at midnight UTC. |
| Everything is slow on the first request | The database was asleep. That is the design, and the frontend's "waking up" banner is for exactly this. |
| The admin dashboard 403s for you | `ADMIN_GOOGLE_SUBS` does not contain your `sub`. It is recomputed on refresh, so it takes up to 15 minutes, or sign out and in. |

---

## 18. When it is live

1. Run the full smoke test once, including the AI checks.
2. Put the real URL in `README.md` where the placeholder is, and add the
   screenshots.
3. Tick section 15 honestly, and write the date next to anything you could not
   check.
4. Update `docs/deploy-readiness.md`: the blockers that are now cleared, and the
   items in section 2 that are now actually verified.
5. Do the first-week cost checks in section 14.
