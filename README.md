# SpikeClip Product & Engineering Package

This package is the working product specification and OpenCode project setup for evolving the existing SpikeClip repository into a general-purpose, bilingual, automated long-form-to-short-form video production platform.

## Start here

1. Read `docs/PRD.md`.
2. Read `docs/REPOSITORY-BASELINE.md` before changing existing code.
3. Read `docs/PIPELINE-SPECIFICATION.md` and `docs/ARCHITECTURE.md`.
4. Read `docs/FIGMA-UI-UX-SPEC.md` for the complete design handoff.
5. Merge `AGENTS.md` guidance into the repository's existing `AGENTS.md`; do not blindly overwrite it.
6. Use `.opencode/` agents, commands, and skills after confirming the current OpenCode CLI version and model catalog.

## Deployment configuration (authentication)

Authentication runs on **Better Auth** (see `docs/SECURITY-AUTH.md`): email/password sign-in and Google sign-in both live under `/api/auth/*`, and the API validates the httpOnly `better-auth.session_token` cookie server-side on every request.

- The signing secret is `BETTER_AUTH_SECRET`, falling back to `JWT_SECRET`; one of them must be set.
- For Google login set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in the API environment. The redirect URI is **derived from `FRONTEND_URL`** (`<FRONTEND_URL>/api/auth/callback/google`) — register that exact URI in Google Cloud Console → Credentials → Authorized redirect URIs, or login fails with `redirect_uri_mismatch`. There is no `GOOGLE_CALLBACK_URL` variable.
- `FRONTEND_URL` must be the public web origin the browser uses (it drives redirects, the session cookie origin and Better Auth's Origin check).
- The web app proxies `/api/*` to the API (`apps/web/src/app/api/[...path]/route.ts`), so keep `INTERNAL_API_URL` pointing at the API service and set `FRONTEND_URL`/`ALLOWED_ORIGINS` to the public web origin.
- `STRIPE_WEBHOOK_SECRET` must be set for the payments webhook to return anything other than 503. It is empty in the local dev env by design.
- `CONTAINER_IMAGE_DIGEST` must be a real `sha256:<64 hex>` digest of the renderer image; render creation is fail-closed without it. Never substitute a made-up value in production.

## Important status labels

- **Confirmed**: explicitly decided by the product owner.
- **Proposed**: a recommended default that still requires validation.
- **Open decision**: must be resolved before the related feature is implemented.
- **P0 / P1 / P2**: release priority, not engineering severity.

## Product decisions confirmed

- Primary users: individual creators, professional creators, and agencies.
- Automation: fully automatic and assisted workflows.
- Initial post-rendering outcome: downloadable files and packages; direct publishing/scheduling is out of initial scope.
- Content: general YouTube genres, not podcasts only.
- Languages: Arabic and English initially, including Egyptian Arabic and Arabic-English code-switching.
- Sources: existing YouTube videos, primarily content the user owns or has permission to repurpose.
- Pipeline: source validation, acquisition, preparation, content understanding, discovery, ranking, boundary optimization, composition, captions, editing, rendering, QA, export.
- Authentication: Better Auth is the selected authentication framework. Authorization and tenant/resource access control remain explicit application responsibilities.

## Existing repository baseline

The public repository README currently describes a monorepo with Next.js 16 / React 19, NestJS 11, PostgreSQL 18, Prisma, Redis 8, BullMQ, MinIO, Nginx, an existing heatmap spike detection flow, an OpenReel-based clip studio, browser rendering using WebCodecs/WebGPU, and FFmpeg fallback. Treat those as the documented baseline, not proof that every feature is fully implemented or production-ready. Audit the checked-out code before implementation.

**Verified rendering status (C7, audit §9/S-7):** every render operation runs on **server-side FFmpeg** (render worker queue, never inside an HTTP request). The browser WebCodecs/WebGPU path does not exist in the codebase and is deferred to P2 (PRD §16 decision record) — do not document or demo it as available.

## Package contents

- `docs/PRD.md` — product requirements and acceptance criteria.
- `docs/REPOSITORY-BASELINE.md` — existing product capabilities and migration guardrails.
- `docs/PIPELINE-SPECIFICATION.md` — all 13 processing stages.
- `docs/ARCHITECTURE.md` — target modular architecture and diagrams.
- `docs/DOMAIN-MODEL.md` — core entities and artifact lifecycle.
- `docs/AI-ENGINE.md` — multimodal analysis and moment ranking.
- `docs/VIDEO-ENGINE.md` — composition, captions, EDL, rendering and QA.
- `docs/SECURITY-AUTH.md` — Better Auth, authorization, rights, security.
- `docs/FIGMA-UI-UX-SPEC.md` — design system, pages, flows, states and interactions.
- `docs/ROADMAP.md` — phased implementation plan and definition of done.
- `docs/OPENCODE-WORKFLOW.md` — model-agnostic OpenCode workflow.
- `.opencode/agents/` — specialized agent definitions.
- `.opencode/commands/` — repeatable slash commands.
- `.opencode/skills/` — project-specific reusable skills.
- `AGENTS.md` — proposed project instruction baseline; merge with the repository's current file.

## Testing

Three test surfaces, all green before any slice is committed:

- `pnpm test` — unit/integration tests for `shared`, `api` and `web` (jest, with coverage).
- `pnpm test:e2e` — API end-to-end tests (`apps/api/test/`) against real Postgres/Redis/MinIO containers; workers do not start, so tests seed rows directly.
- `pnpm test:ui` — browser end-to-end tests (`apps/web/e2e/`, Playwright) that boot `pnpm dev:api` + `pnpm dev:web` when they are not already running (`reuseExistingServer`) and drive the real Better Auth cookie flow through the Next.js `/api` proxy. Requires the system Google Chrome (`channel: "chrome"`) — no browser download. Accounts are created through the sign-up form with unique `ui-*@example.test` addresses.

CI runs `prisma:validate`, lint, unit tests with coverage (shared, API and web), the API e2e suites against service containers, the Playwright browser suites, the backup→restore drill, build, and the warn-only repo-map/depcruise checks. The same e2e surfaces also run locally (`pnpm test:e2e`, `pnpm test:ui`).

## Do not treat generated visual references as final Figma assets

The PNGs in `docs/assets/` are visual direction references. They are not editable Figma frames, production screenshots, or proof of a completed Figma file. Use the Figma handoff specification to create the actual editable design system and frames in the connected Figma workspace.
