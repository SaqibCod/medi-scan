# deploy/

Production deployment files for the backend. The step-by-step runbook is
[`docs/deploy.md`](../docs/deploy.md); the design and the reasons are
[`docs/plan.md`](../docs/plan.md) section 11.

**Nothing here has been deployed.** These files are written, validated and tested
against a local production-like stack, and no server exists yet.

| File | What it is |
|---|---|
| `docker-compose.prod.yml` | Caddy and the backend. Two containers, one internal network, and **only Caddy publishes a port** |
| `Caddyfile` | TLS, the security headers, the 11 MB body limit, and the two paths that are public |
| `setup-server.sh` | Run once as root on a fresh box: Docker, 2 GB swap, unattended security upgrades, `/opt/medi-scan` |
| `deploy.sh` | Deploy one image tag, with a health gate and a real rollback |
| `smoke-test.sh` | Eight checks that say whether a deployment is actually working |

The environment file is **not** here and never will be. Copy
[`.env.production.example`](../.env.production.example) to `/opt/medi-scan/.env`,
fill it in on the server, and `chmod 600` it. Nothing in this directory prints the
contents of one.

## The shape of it

```text
                      internet
                          │
                    :80   │   :443          ← the only published ports
                          ▼
                  ┌───────────────┐
                  │     caddy     │  TLS, HSTS, 11 MB cap
                  └───────┬───────┘  /api/*  and  /actuator/health  →  everything else 404
                          │
                  internal network only
                          │
                  ┌───────▼───────┐
                  │    backend    │  no published port, unprivileged user,
                  └───────┬───────┘  1.5 GB limit, healthcheck on liveness
                          │ TLS
                       Neon (off-box)
```

## Using it

```bash
# once, as root, on a fresh Ubuntu arm64 box
sudo ./setup-server.sh

# then, with /opt/medi-scan/.env written by hand
./deploy.sh <git-sha>          # the tag the GitHub Actions run printed
./deploy.sh --status           # what is running, and what rollback would use
./deploy.sh --rollback         # back to the previous tag

# any time, against anything
./smoke-test.sh https://api.example.duckdns.org https://medi-scan.example.com
./smoke-test.sh --skip-ai https://...        # without spending model calls
```

**The first deployment is the one exception.** There is nothing to roll back to and
Caddy has not been issued a certificate yet, so the smoke test cannot pass over
HTTPS:

```bash
./deploy.sh --no-smoke <git-sha>
./smoke-test.sh https://<domain> https://<site>   # once TLS is up
```

## What makes a failed deployment safe

`deploy.sh` is built so that a bad deployment ends with the previous version
running, and so that re-running it is never worse than running it once:

1. **It pulls before it switches.** A typo'd tag, an expired registry login or a
   network failure stops there, with the old version still serving.
2. **It only records a tag as current after it is healthy** *and* the smoke test
   has passed. The state file therefore always names a version that worked.
3. **It rolls back on failure** — of the start, the health check, or the smoke test
   — and waits for the previous tag to be healthy before reporting.
4. **It prunes only untagged images.** Never `-a`: the previous tag is the rollback
   target and has to survive the prune that follows its own replacement.

## Why the fallback host needs nothing new

When the AWS credits run out, the same image and the same compose file move to an
Oracle Cloud Always Free Ampere instance. Only the DNS record, the firewall rules
and the env file change — which is why the image is built for `linux/arm64` and why
nothing here assumes AWS.
