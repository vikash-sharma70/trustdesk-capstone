# ---------------------------------------------------------------------------
# TrustDesk image (multi-stage, non-root, production dependencies only):
# the API plus the built support-agent UI, which the API serves at `/`.
# Build context: repository root (needs backend/, frontend/ and the data/ seed pack).
# ---------------------------------------------------------------------------

ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-bookworm-slim AS base
# OpenSSL is required by the Prisma query engine.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && apt-get clean \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend

# ---- ui: build the React support-agent UI into static assets ----
# (lint, typecheck and the UI test suite run in CI; the image only needs the bundle)
FROM node:${NODE_VERSION}-bookworm-slim AS ui
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/index.html frontend/vite.config.ts ./
COPY frontend/public ./public
COPY frontend/src ./src
RUN npx vite build

# ---- build: install all deps, generate Prisma client, compile TypeScript ----
FROM base AS build
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY backend/prisma ./prisma
RUN npx prisma generate
COPY backend/tsconfig.json backend/tsconfig.build.json ./
COPY backend/src ./src
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

# ---- runtime: minimal image running as the unprivileged `node` user ----
FROM base AS runtime
ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/app/data \
    STATIC_DIR=/app/public \
    NPM_CONFIG_UPDATE_NOTIFIER=false
COPY --from=build --chown=node:node /app/backend/node_modules ./node_modules
COPY --from=build --chown=node:node /app/backend/dist ./dist
COPY --chown=node:node backend/prisma ./prisma
COPY --chown=node:node backend/package.json ./package.json
COPY --chown=node:node backend/docker-entrypoint.sh ./docker-entrypoint.sh
COPY --chown=node:node data /app/data
COPY --from=ui --chown=node:node /app/frontend/dist /app/public
RUN chmod 0555 ./docker-entrypoint.sh

USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["./docker-entrypoint.sh"]
