#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Deploy or update TrustDesk on the server (run from anywhere inside the repository):
#   ./deploy/deploy.sh            pull the latest main, rebuild, restart, verify
#   ./deploy/deploy.sh --no-pull  rebuild and restart the current checkout
#
# Migrations and the (idempotent) seed run automatically when the API container starts.
# ---------------------------------------------------------------------------
set -euo pipefail

cd "$(dirname "$0")/.."
COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.prod.yml)

if [ ! -f .env ]; then
  echo "Missing .env: cp .env.example .env and fill in the secrets and DOMAIN." >&2
  exit 1
fi
DOMAIN=$(grep -E '^DOMAIN=' .env | tail -n1 | cut -d= -f2- | tr -d '"' || true)
if [ -z "$DOMAIN" ]; then
  echo "Set DOMAIN in .env (a DNS name pointing at this server, e.g. <ip>.sslip.io)." >&2
  exit 1
fi

if [ "${1:-}" != "--no-pull" ]; then
  echo "==> Pulling the latest code"
  git pull --ff-only
fi
echo "==> Deploying $(git rev-parse --short HEAD)"

"${COMPOSE[@]}" config --quiet
"${COMPOSE[@]}" build --pull
"${COMPOSE[@]}" up -d --remove-orphans

echo "==> Waiting for the API to become healthy"
status=starting
for _ in $(seq 1 60); do
  container=$("${COMPOSE[@]}" ps -q api)
  status=$(docker inspect -f '{{.State.Health.Status}}' "$container" 2>/dev/null || echo starting)
  [ "$status" = "healthy" ] && break
  sleep 5
done
if [ "$status" != "healthy" ]; then
  echo "API did not become healthy (status: $status). Recent logs:" >&2
  "${COMPOSE[@]}" logs --tail=80 api >&2
  exit 1
fi

echo "==> Checking https://$DOMAIN"
for _ in $(seq 1 24); do
  if curl -fsS --max-time 10 "https://$DOMAIN/health/ready" >/dev/null 2>&1; then
    echo "TrustDesk is live at https://$DOMAIN"
    docker image prune -f >/dev/null
    exit 0
  fi
  sleep 5 # first start: Caddy is obtaining the TLS certificate
done
echo "The API is healthy but https://$DOMAIN is not reachable yet." >&2
echo "Check that DNS points at this server and ports 80/443 are open:" >&2
"${COMPOSE[@]}" logs --tail=40 caddy >&2
exit 1
