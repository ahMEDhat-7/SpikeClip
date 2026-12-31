# syntax=docker/dockerfile:1

# ─── Base (shared deps) ───
ARG IMAGE_TAG=latest
FROM ghcr.io/ahmedhat-7/spikeclip-base:${IMAGE_TAG} AS base

WORKDIR /app

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches ./patches
COPY packages/shared/package.json ./packages/shared/
COPY apps/web/package.json ./apps/web/

# ─── Builder (dev deps + build) ───
FROM base AS builder

# Values are compiled into the Next.js client bundle at build time.
ARG NEXT_PUBLIC_API_URL=/api
ARG NEXT_PUBLIC_SITE_URL=http://localhost
ARG NEXT_PUBLIC_DOMAIN=localhost
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL} \
    NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL} \
    NEXT_PUBLIC_DOMAIN=${NEXT_PUBLIC_DOMAIN}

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
# In this pnpm monorepo, Next's standalone trace preserves the app-relative
# path (apps/web). The generated server.js therefore lives one level deeper
# than the standalone output root.
WORKDIR /app/apps/web/apps/web
COPY --from=builder /app/apps/web/.next/standalone ./
# Static assets and public files must sit beside the generated server.js app.
COPY --from=builder /app/apps/web/.next/static ./.next/static
COPY --from=builder /app/apps/web/public ./public
COPY --from=builder /app/packages/shared /app/packages/shared

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs && chown -R nextjs:nodejs /app

USER nextjs
ENV PORT=3000
EXPOSE 3000
CMD ["node", "server.js"]
