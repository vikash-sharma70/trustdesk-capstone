#!/bin/sh
# Container start-up: migrate -> (optionally) seed -> serve.
set -eu

echo "[entrypoint] applying database migrations"
./node_modules/.bin/prisma migrate deploy

if [ "${SEED_ON_START:-true}" = "true" ]; then
  echo "[entrypoint] seeding capstone data pack (idempotent)"
  node dist/seed/cli.js
fi

echo "[entrypoint] starting TrustDesk API"
exec node dist/server.js
