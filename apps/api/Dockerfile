# syntax=docker/dockerfile:1

# ─── Base (shared deps) ───
ARG IMAGE_TAG=latest
FROM ghcr.io/ahmedhat-7/spikeclip-base:${IMAGE_TAG} AS base

WORKDIR /app

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches ./patches
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/api/prisma ./apps/api/prisma
ENV DATABASE_URL="postgresql://user:pass@localhost:5432/db"

# ─── Builder (dev deps + build) ───
FROM base AS builder

RUN pnpm install --frozen-lockfile
COPY packages/shared ./packages/shared
RUN pnpm --filter @spikeclip/shared build
COPY apps/api ./apps/api
RUN pnpm --filter @spikeclip/api build
RUN pnpm --filter @spikeclip/api exec prisma generate

# ─── Migrate (dev deps + prisma CLI for migrations) ───
FROM builder AS migrate

WORKDIR /app/apps/api
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

# ─── Production (prod deps only) ───
FROM base AS production

RUN pnpm install --frozen-lockfile --prod
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/packages/shared ./packages/shared

# M1-08 (D-R10 / BLK-012 residual): bundled OFL caption fonts (O10).
# The base image ships NO fonts; `compile()`/`writeAss` resolve the
# `fontsdir` by EXACT libass family name (Inter Variable / Noto Sans
# Arabic), so these are required for any caption render. No `fc-cache`
# and no fontconfig fuzzy match — resolution is `fontsdir`-only. The
# worker re-verifies per-file + licence hashes against this set at
# render time (D-R09) and fails closed (ASSET_MISSING) on any drift.
COPY --from=builder /app/apps/api/assets/fonts ./apps/api/assets/fonts

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nestjs && chown -R nestjs:nodejs /app

COPY apps/api/entrypoint.sh ./apps/api/entrypoint.sh
RUN chmod +x ./apps/api/entrypoint.sh

USER nestjs
WORKDIR /app/apps/api
EXPOSE 3001
CMD ["./entrypoint.sh"]