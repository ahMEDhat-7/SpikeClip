# syntax=docker/dockerfile:1

# ─── Base (shared deps) ───
FROM spikeclip-base:ci AS base

WORKDIR /app

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches ./patches
COPY packages/shared/package.json ./packages/shared/
COPY apps/web/package.json ./apps/web/

# ─── Builder (dev deps + build) ───
FROM base AS builder

RUN pnpm install --frozen-lockfile
COPY packages/shared ./packages/shared
RUN pnpm --filter @spikeclip/shared build
COPY apps/web ./apps/web
# next/font/local resolves font files at build time; include the shared font assets
# referenced by the web app even though the API image owns their canonical source.
COPY apps/api/assets/fonts ./apps/api/assets/fonts
RUN pnpm --filter @spikeclip/web build

# ─── Production (prod deps only) ───
FROM base AS production

RUN pnpm install --frozen-lockfile --prod
# Next.js standalone output contains the minimal production server and traced deps.
COPY --from=builder /app/apps/web/.next/standalone ./
COPY --from=builder /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder /app/apps/web/public ./apps/web/public
COPY --from=builder /app/packages/shared ./packages/shared

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs && chown -R nextjs:nodejs /app

USER nextjs
WORKDIR /app/apps/web
ENV PORT=3000
EXPOSE 3000
CMD ["node", "server.js"]