# SpikeClip — Go-Live Checklist (staging → production)

**Status:** C7 (Tier C). This is the go/no-go gate referenced by
`docs/PRD.md` §16 (including the YouTube acquisition legal sign-off).
Every unchecked box in §§1–5 is a **NO-GO**. Procedures live in
`docs/RUNBOOK.md`; the deploy path is `docs/RUNBOOK.md` §5 (C6, automated).

Target topology: self-hosted host + Docker Compose (Postgres / Redis /
MinIO or local storage driver) + systemd (`spikeclips-api`, `spikeclips-web`)
+ nginx (`docker/nginx.conf`).

Staging status (2026-12-31): the Azure VM deployment at `https://51.107.74.80`
is documented with live evidence and accepted staging deviations in
`docs/AZURE-STAGING-ASSURANCE.md`. Staging checks are **not** substituted for
the production GO gates below.

## 1. Secrets and environment (fail-closed items first)

- [ ] `JWT_SECRET` (or `BETTER_AUTH_SECRET`) set to a strong random value — auth cannot run without one.
- [ ] `FRONTEND_URL` + `ALLOWED_ORIGINS` set to the **public** web origin (session-cookie origin, OAuth redirect, Better Auth origin check).
- [ ] `CLIP_SIGNING_SECRET` set — download URLs are HMAC-signed.
- [ ] `CONTAINER_IMAGE_DIGEST` set to a **real** `sha256:<64 hex>` renderer digest — render creation is fail-closed without it.
- [ ] `METRICS_TOKEN` set — `/api/metrics` returns 403 in production without it (`RUNBOOK` §3).
- [ ] `MAX_MONTHLY_COST_USD` set to the intended cap — **unset = unlimited**; an invalid value or an unreadable usage ledger denies all spend (fail-closed, C3c / `RUNBOOK` §6).
- [ ] `RESEND_API_KEY` + `EMAIL_FROM` set — without them verification/reset/invite mail cannot be delivered and `requireEmailVerification` stays off (C2).
- [ ] Providers: `ASR_API_URL` / `ASR_MODEL` / `ASR_API_KEY` and `LLM_API_URL` / `LLM_MODEL` / `LLM_API_KEY` point at the intended services.
- [ ] `RETENTION_SOURCE_DAYS` / `RETENTION_RENDER_DAYS` / `RETENTION_AUDIT_DAYS` reviewed (defaults 30 / 90 / 365, C3b).
- [ ] Passwords changed from every dev default: `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD` (and MinIO access keys if separate).
- [ ] Optional integrations as needed: Google OAuth (`GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, redirect URI = `<FRONTEND_URL>/api/auth/callback/google`), Stripe (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, price IDs — webhook answers 503 until the secret exists), `SENTRY_DSN`.
- [ ] Secrets exist only in the VPS environment files — nothing sensitive in git.

## 2. Continuous delivery (C6)

- [ ] Repo secrets `VPS_HOST` + `VPS_SSH_KEY` set (optional: `VPS_USER`, `VPS_PORT`, `VPS_DEPLOY_DIR`, `VPS_ENV_FILE`, `VPS_HEALTH_URL`) so the `deploy-vps` job stops skipping (`RUNBOOK` §5).
- [ ] One deploy observed green end-to-end (install → migrate → build → restart → health gate).
- [ ] **Rollback proven once** — force a failure (bad SHA / stopped service) and confirm the job exits non-zero after restoring the previous release and that traffic still serves.

## 3. Infrastructure

- [ ] Compose infra healthy: Postgres, Redis with **`noeviction`** (BullMQ requirement, `RUNBOOK` §6), MinIO.
- [ ] systemd units `spikeclips-api` / `spikeclips-web` enabled and `active`; API bound to `127.0.0.1:3001`.
- [ ] nginx (`docker/nginx.conf`) serving TLS publicly: `GET /` and `GET /api/health` return 200 through the public origin; `/api/metrics` **not** reachable publicly.
- [ ] Backup cron installed **and one full backup → restore → verify drill completed successfully** (`RUNBOOK` §4).
- [ ] Disk headroom ≥ 30 % for renders + retention windows; weekly `df` check on the calendar (`RUNBOOK` §9).

## 4. Verification gates

- [ ] `GET /api/health` → `"status":"ok"` with `database`/`redis`/`storage`/`queues` all `ok`.
- [ ] Metrics scrape works with the bearer token (`RUNBOOK` §3).
- [ ] Benchmark run **on the VPS**: `BASE_URL=http://127.0.0.1:3001 scripts/bench-api.sh` — project creation p95 < 500 ms and `non-2xx = 0` (`docs/BENCHMARKS.md` §4).
- [ ] Budget cap observed live once: with `MAX_MONTHLY_COST_USD=0` a transcription or render enqueue returns **402 `BUDGET_EXCEEDED`** and no job appears; restore the real cap afterwards (`RUNBOOK` §6).
- [ ] Caption spot-check: one **Arabic (RTL)** and one **English** clip render with correct shaping, direction and timing (acceptance criterion 17).
- [ ] One real end-to-end smoke project on the VPS: authorized YouTube URL → pipeline completes → QA pass → individual + ZIP download via signed URLs.
- [ ] Retention sweep ran once without errors (`RUNBOOK` §6 "Retention sweep failures").
- [ ] SSE progress verified on staging: a stage transition is visible in the UI within 5 s (`BENCHMARKS` §3).

## 5. Legal / policy sign-off

- [ ] **YouTube acquisition sign-off** — legal/policy approval of the acquisition path for launch (`PRD` §16). The code being in place is not permission to operate; do not skip this box because the pipeline works.

## 6. Decision

- [ ] All boxes checked → **GO**. Otherwise **NO-GO**: record the failing item(s) below and re-run this list after the fix.

| Date | Decision | Owner | Notes |
|---|---|---|---|
| _pending_ | | | |
