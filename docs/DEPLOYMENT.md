# Deploying TrustDesk to DigitalOcean

TrustDesk ships as one Docker image containing the API and the built UI. In production it
runs on a single Droplet with Docker Compose:

```
Internet ──► :80 / :443  Caddy (automatic HTTPS, HTTP→HTTPS redirect, gzip/zstd)
                           │  reverse_proxy (private network)
                           ▼
                         api :8080   (Node.js, serves /api/v1 and the UI; not published)
                           │
                           ▼
                         db :5432    (PostgreSQL 16, named volume; not published)
```

The files involved:

| File | Purpose |
|---|---|
| [`docker-compose.yml`](../docker-compose.yml) | Base stack: `db` + `api` |
| [`docker-compose.prod.yml`](../docker-compose.prod.yml) | Production overlay: adds Caddy, removes the API's published port, sets `TRUST_PROXY=1`, restart policies and log rotation |
| [`deploy/Caddyfile`](../deploy/Caddyfile) | TLS and reverse proxy for `$DOMAIN` |
| [`deploy/bootstrap-droplet.sh`](../deploy/bootstrap-droplet.sh) | One-time server setup (Docker, firewall, swap, updates, `deploy` user) |
| [`deploy/deploy.sh`](../deploy/deploy.sh) | Pull, build, restart, wait for health, verify HTTPS |
| [`deploy/backup-db.sh`](../deploy/backup-db.sh) | Compressed `pg_dump` with 7-day rotation |
| [`e2e/smoke.mjs`](../e2e/smoke.mjs) | Post-deploy verification of every Must Have flow |

## 1. Create the Droplet

1. In the DigitalOcean control panel, choose **Create → Droplets**.
2. Region: the one closest to your users, e.g. **Bangalore (BLR1)**.
3. Image: **Ubuntu 24.04 (LTS) x64**.
4. Size: **Basic, Regular, 2 GB RAM / 1 vCPU** (about $12/month). A 1 GB droplet also works,
   because the bootstrap adds 2 GB of swap for the image build.
5. Authentication: **SSH key**. Add your public key (`cat ~/.ssh/id_ed25519.pub`). Do not use
   password login.
6. Optional: enable **backups** and **monitoring**.
7. Create it and note its public IPv4 address, e.g. `203.0.113.10`.

## 2. Pick a domain name

Caddy needs a DNS name that resolves to the Droplet so it can obtain a Let's Encrypt
certificate.

- **Your own domain:** add an `A` record, e.g. `trustdesk.example.com → 203.0.113.10`.
- **No domain:** use the free wildcard DNS of [sslip.io](https://sslip.io). Write the IP with
  dashes, e.g. `203-0-113-10.sslip.io`. It resolves to the IP with no setup.

## 3. Bootstrap the server (once)

```bash
ssh root@203.0.113.10
git clone https://github.com/vikash-sharma70/trustdesk-capstone.git /root/trustdesk-capstone
bash /root/trustdesk-capstone/deploy/bootstrap-droplet.sh
```

The script installs Docker Engine and the Compose plugin from Docker's repository. It also
sets up:

- a `ufw` firewall that allows SSH, 80 and 443 only;
- `fail2ban` and unattended security upgrades;
- 2 GB of swap and Docker log rotation;
- a `deploy` user in the `docker` group, with your SSH key.

It is safe to re-run.

## 4. Configure and deploy

```bash
ssh deploy@203.0.113.10
git clone https://github.com/vikash-sharma70/trustdesk-capstone.git
cd trustdesk-capstone
cp .env.example .env
nano .env
```

Set at least the following:

| Variable | Value |
|---|---|
| `POSTGRES_PASSWORD` | `openssl rand -base64 24` |
| `JWT_SECRET` | `openssl rand -base64 48` (the API refuses to start without it) |
| `SEED_DEMO_PASSWORD` | Password for the demo users (at least 10 characters) |
| `DOMAIN` | e.g. `203-0-113-10.sslip.io` |
| `LLM_PROVIDER` | `gemini` for the real model, `mock` for the offline provider |
| `GEMINI_API_KEY` | Key from <https://aistudio.google.com/apikey> (only in `.env` on the server, never in git) |
| `GEMINI_THINKING_BUDGET` | `0` is recommended on the free tier (faster, fewer tokens) |
| `EVAL_CONCURRENCY` | `1` on the free tier (avoids 429 rate limits during eval runs) |

Then deploy:

```bash
chmod 600 .env
./deploy/deploy.sh
```

The script does the following:

1. Pulls `main`.
2. Validates the Compose files.
3. Builds the image and starts `db`, `api` and `caddy`.
4. Waits for the API health check. On start the API applies migrations and runs the
   idempotent seed.
5. Waits until `https://$DOMAIN/health/ready` answers, which includes the time Caddy needs to
   obtain the certificate.

Open `https://$DOMAIN` and sign in as `agent@trustdesk.local`, `manager@trustdesk.local`
or `admin@trustdesk.local` with `SEED_DEMO_PASSWORD`.

## 5. Verify the deployment end to end

From your laptop:

```bash
cd e2e && npm ci
BASE_URL=https://203-0-113-10.sslip.io E2E_PASSWORD='<SEED_DEMO_PASSWORD>' node smoke.mjs
# Browser tests as well:
npx playwright install chromium
BASE_URL=https://203-0-113-10.sslip.io E2E_PASSWORD='<SEED_DEMO_PASSWORD>' npx playwright test
```

`smoke.mjs` runs 37 checks: platform, auth and roles, seed data, retrieval, triage, cited
drafts, traces, the approval-gated replacement with idempotency, adversarial tickets,
feedback, and a full eval run. With Gemini on the free tier, the eval takes a few minutes;
raise `EVAL_TIMEOUT_S` if needed. To check a live demo without writing anything, use
`SMOKE_MODE=readonly`.

Run the eval inside the server for the report:

```bash
docker compose exec api npm run eval:prod -- --out /tmp/EVAL_REPORT.md
docker compose cp api:/tmp/EVAL_REPORT.md ./EVAL_REPORT.md
```

## 6. Operate

| Task | Command (in `~/trustdesk-capstone`) |
|---|---|
| Update to the latest `main` | `./deploy/deploy.sh` |
| Status | `docker compose -f docker-compose.yml -f docker-compose.prod.yml ps` |
| Logs (JSON) | `docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f api` |
| Restart the API | `docker compose -f docker-compose.yml -f docker-compose.prod.yml restart api` |
| Change config | Edit `.env`, then `./deploy/deploy.sh --no-pull` |
| Back up now | `./deploy/backup-db.sh` (writes to `/var/backups/trustdesk`) |
| Daily backup | `crontab -e` → `30 2 * * * /home/deploy/trustdesk-capstone/deploy/backup-db.sh >> /var/backups/trustdesk/backup.log 2>&1` |

**Restore a backup** (replaces the current data):

```bash
COMPOSE="docker compose -f docker-compose.yml -f docker-compose.prod.yml"
$COMPOSE stop api
$COMPOSE exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' \
  < /var/backups/trustdesk/trustdesk-<timestamp>.dump
$COMPOSE start api
```

**Rollback** to a previous version: `git checkout <commit> && ./deploy/deploy.sh --no-pull`.
Migrations are additive, so an older image still runs on a newer schema for these releases.

## Security notes

- Only Caddy publishes ports. The API and PostgreSQL are reachable only on the private Compose
  network. Docker's iptables rules therefore expose nothing else, even though Docker bypasses
  `ufw` for published ports.
- TLS is automatic, and HTTP redirects to HTTPS (`308`). The API sets HSTS, a strict CSP and the
  other security headers itself.
- `TRUST_PROXY=1` makes per-IP rate limits use the real client address that Caddy forwards.
- Secrets live only in `.env` on the server (`chmod 600`). They are never baked into the image:
  `.dockerignore` excludes every `.env`.
- The container runs as the unprivileged `node` user. Logs are rotated (10 MB × 5 per
  container).
- Members of the `docker` group are effectively root. Give the `deploy` account only to
  operators.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `deploy.sh` waits on HTTPS forever | DNS does not point at the Droplet yet, or 80/443 are blocked. Check `dig +short $DOMAIN` and `$COMPOSE logs caddy` |
| API unhealthy at start | `$COMPOSE logs api`. Common causes: missing `JWT_SECRET`, or `SEED_DEMO_PASSWORD` shorter than 10 characters |
| Build killed (out of memory) | The swap file is missing. Re-run the bootstrap or use a 2 GB droplet |
| `AI_PROVIDER_ERROR` / 429 from Gemini | Free-tier quota. Lower `EVAL_CONCURRENCY` to 1 and set `GEMINI_THINKING_BUDGET=0`; triage and draft retry with back-off |
| `Too many failed login attempts` | 10 failed logins per 15 minutes per IP; successful logins are not counted. Wait, or restart the API |
