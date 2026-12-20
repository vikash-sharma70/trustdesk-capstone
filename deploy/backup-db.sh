#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Back up the TrustDesk database (PostgreSQL custom format) and keep the last N days.
#   ./deploy/backup-db.sh
# Daily at 02:30 (crontab -e as the deploy user):
#   30 2 * * * /home/deploy/trustdesk-capstone/deploy/backup-db.sh >> /var/backups/trustdesk/backup.log 2>&1
# Restore: see docs/DEPLOYMENT.md.
# ---------------------------------------------------------------------------
set -euo pipefail

cd "$(dirname "$0")/.."
BACKUP_DIR="${BACKUP_DIR:-/var/backups/trustdesk}"
KEEP_DAYS="${KEEP_DAYS:-7}"
COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.prod.yml)

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
target="$BACKUP_DIR/trustdesk-$(date -u +%Y%m%dT%H%M%SZ).dump"

# Credentials come from the db container's own environment; nothing is passed on the CLI.
"${COMPOSE[@]}" exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  > "$target.partial"
mv "$target.partial" "$target"
chmod 600 "$target"
echo "$(date -u +%FT%TZ) backup written: $target ($(du -h "$target" | cut -f1))"

# Rotate: only files this script created, only inside the backup directory.
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'trustdesk-*.dump' -mtime +"$KEEP_DAYS" -print -delete
