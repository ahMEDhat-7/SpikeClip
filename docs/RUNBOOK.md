# SpikeClip Operations Runbook

**Scope:** operating SpikeClip on a self-hosted VPS with Docker Compose
(infrastructure containers) + systemd (application processes).

The Azure staging deployment (`51.107.74.80`, `NODE_ENV=staging`) instead runs
all application processes and nginx as Docker Compose services on one VM, with
HTTPS on the static IP via `scripts/bootstrap-ip-https.sh`; see
`docs/AZURE-STAGING-ASSURANCE.md` for its verified inventory, offsite Blob
backups, power schedule and health probe.

**Companions:** `docs/ARCHITECTURE.md` (structure), `docs/PRD.md` §16
(retention/limits decisions), `docs/audit/REPOSITORY-AUDIT.md` §12–13 (CI/CD
topology and known risks).

**First rule of triage:** start from the user-visible symptom and a time
range, then work down this order — **metrics** (`/api/metrics`) → **health**
(`/api/health/ready`) → **logs** → **data** (stage executions, queue states). Every
incident below lists its first command.

---

## 1. Service topology

| Component                                                | Where it runs                            | Start / stop                                                        | Logs                                          |
| -------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------- |
| PostgreSQL 18, Redis 8, MinIO                            | Docker Compose (`docker-compose.yml`)    | `docker compose up -d postgres redis minio` (see `scripts/prod.sh`) | `docker compose logs -f postgres redis minio` |
| API (NestJS, port 3001, binds `127.0.0.1` in production; no workers) | systemd `spikeclips-api` | `sudo systemctl start\|stop\|restart spikeclips-api` | `journalctl -u spikeclips-api -f` |
| Workers (BullMQ consumers; no HTTP listener) | systemd template `spikeclips-worker@.service` | `sudo systemctl start\|stop\|restart spikeclips-worker@{network,compute,render,package,maintenance}` | `journalctl -u spikeclips-worker@network -f` (replace class as needed) |
| Web (Next.js, port 3000) | systemd `spikeclips-web` | `sudo systemctl start\|stop\|restart spikeclips-web` | `journalctl -u spikeclips-web -f` |
| Nginx (public port 80 → web + `/api/` → API)             | system nginx, config `docker/nginx.conf` | `sudo systemctl reload nginx`                                       | `/var/log/nginx/error.log`                    |

Dev machine equivalents: `pnpm dev:api` / `pnpm dev:web` (they read
`apps/api/.env`). The example env keeps `WORKER_CLASSES=all` for combined local
development. For production, the API unit sets `WORKER_CLASSES=none`; each systemd worker
instance sets its own class (`network`, `compute`, `render`, `package`, or `maintenance`) so
resource-heavy work can be placed and scaled independently. For local testing,
run `WORKER_CLASSES=network pnpm --filter @spikeclip/api start:worker`.

**Startup verification:** the API log should show Nest startup and the API listener; it must not start BullMQ consumers. The worker log should show `Worker process ready (classes: ...)` only after configured workers and pipeline recovery have initialized. A worker startup recovery failure is logged as degraded and retried. Check both units independently with `systemctl status spikeclips-api spikeclips-worker@network spikeclips-worker@compute spikeclips-worker@render spikeclips-worker@package spikeclips-worker@maintenance spikeclips-worker@maintenance`.

---

## 2. Health checks

Use separate probes:

- `GET http://127.0.0.1:3001/api/health/live` — process liveness only. It does not
  contact dependencies and should be used by process supervisors for restart
  decisions, not as a traffic readiness gate.
- `GET http://127.0.0.1:3001/api/health/ready` — API readiness. Returns 200 only
  when PostgreSQL, Redis and the configured storage adapter pass bounded probes;
  otherwise it returns 503. The public response intentionally contains no
  dependency topology, queue counts, credentials or internal error details.

The deployment script gates on `/api/health/ready`. When readiness fails,
inspect service logs and dependency health directly:

| Dependency | First action |
| --- | --- |
| PostgreSQL | `docker compose ps postgres`; inspect `DATABASE_URL` and `docker compose logs postgres`. |
| Redis | `docker compose ps redis`; verify `REDIS_PASSWORD` and inspect Redis logs. |
| Storage | Verify `STORAGE_DRIVER`, bucket/credentials and `docker compose ps minio` when MinIO is selected. |

A 200 liveness response does not mean the API can serve traffic. Do not route
requests or declare a release healthy until readiness returns 200.


---

## 3. Metrics (Prometheus)

`GET /api/metrics` (Prometheus text exposition). **The endpoint is
fail-closed in production:** without `METRICS_TOKEN` it returns 403, and with
it configured every scrape needs `Authorization: Bearer <METRICS_TOKEN>`
(constant-time compare). In dev/test it is open.

Scrape from the same host (the API binds `127.0.0.1` in production, so
external nginx access is already blocked):

```yaml
# prometheus.yml
scrape_configs:
  - job_name: spikeclip-api
    scrape_interval: 15s
    authorization:
      credentials_file: /etc/spikeclip/metrics-token # contains METRICS_TOKEN
    static_configs:
      - targets: ["127.0.0.1:3001"]
```

Manual check:

```bash
curl -s -H "Authorization: Bearer $METRICS_TOKEN" http://127.0.0.1:3001/api/metrics | head
```

### Key series and what to do about them

| Series                                                                               | Signal                   | Alert on                        | First action                                                                    |
| ------------------------------------------------------------------------------------ | ------------------------ | ------------------------------- | ------------------------------------------------------------------------------- |
| `rate(spikeclip_http_requests_total{status=~"5.."}[5m])`                             | user-facing errors       | > 0 sustained                   | `journalctl -u spikeclips-api` around the timestamp; Sentry if `SENTRY_DSN` set |
| `histogram_quantile(0.95, rate(spikeclip_http_request_duration_seconds_bucket[5m]))` | latency                  | p95 > 2 s                       | Which `route` label? Drill into that path's logs                                |
| `spikeclip_queue_jobs{state="waiting"}`                                              | backlog (USE saturation) | growing for > 15 min            | §6 “Pipeline stuck”                                                             |
| `spikeclip_queue_jobs{state="active"}`                                               | in-flight work           | > 10 sustained                  | Worker concurrency / slow renders (§6)                                          |
| `spikeclip_queue_jobs{state="failed"}`                                               | failing jobs             | increasing                      | §6 “Failed jobs”                                                                |
| `nodejs_heap_size_used_bytes` / event-loop lag (default metrics)                     | memory pressure          | steady climb                    | leak triage; restart is a mitigation, not a fix                                 |
| `spikeclip_build_info`                                                               | deploy marker            | version ≠ expected after deploy | confirm the systemd unit runs the new `dist/`                                   |

Notes:

- The `route` label is always the Express route **template**
  (`/api/projects/:projectId`), never a raw URL — cardinality is bounded.
- Requests handled outside Nest routes (Better Auth, 404s) are the single
  `route="unmatched"` label.
- Queue gauges cover the seven API-side queues (`analysis`, `export`,
  `source`, `scene-generation`, `project-export`, `content-understanding`,
  `export-package`). The `render` and `retention` queues are owned by their
  worker modules; watch them via `spikeclip_queue_jobs` when workers share the
  process, or via worker logs otherwise.
- If Redis hovers unreachable, gauges keep their last values (the scrape
  stays green by design) — cross-check with `/api/health/ready`.

---

## 4. Backups and restore

Scripts: `scripts/backup-db.sh`, `scripts/restore-db.sh`,
`scripts/backup-drill.sh` (shared helper: `scripts/lib-pg.sh`). They talk to
the Postgres **container** by default (`docker exec pg_dump` — same major
version as the server, no version-mismatch failures) and fall back to local
`pg_*` clients with standard `PG*` env vars.

### Scheduled backups (cron on the VPS)

```cron
# Nightly dump at 02:30 server time, 14 days of retention
30 2 * * * cd /opt/SpikeClip && BACKUP_DIR=/var/backups/spikeclip BACKUP_RETENTION_DAYS=14 ./scripts/backup-db.sh >> /var/log/spikeclip-backup.log 2>&1
```

| Env                                        | Default                                             | Meaning                                        |
| ------------------------------------------ | --------------------------------------------------- | ---------------------------------------------- |
| `BACKUP_DIR`                               | `/var/backups/spikeclip`                            | where `.sql.gz` files land                     |
| `BACKUP_RETENTION_DAYS`                    | `14`                                                | prune dumps older than N days (`0` = keep all) |
| `PG_CONTAINER` / `PG_DATABASE` / `PG_USER` | `spikeclips-postgres` / `spikeclips` / `spikeclips` | target selection                               |

Dumps are written `.part` → gzip-tested → renamed, so a crash never leaves a
corrupt file under the final name.

### Restore (disaster recovery)

```bash
# 1. Identify the dump (newest first)
ls -lt /var/backups/spikeclip/

# 2. Restore — DESTRUCTIVE: drops and recreates the target database
./scripts/restore-db.sh /var/backups/spikeclip/spikeclips-<stamp>.sql.gz spikeclips --yes

# 3. Verify the API comes back against the restored data
sudo systemctl restart spikeclips-api
curl -s http://127.0.0.1:3001/api/health/ready
```

The load runs with `ON_ERROR_STOP=1`: any SQL error aborts non-zero instead
of leaving a half-restored database.

### Verifying the backups (do this, don't assume)

```bash
./scripts/backup-drill.sh
# === DRILL PASS: 26 tables, schema and row counts identical ===
```

The drill backs up the live database, restores it into
`<db>_restore_drill`, diffs public table lists **and per-table row counts**,
then drops the drill database. It runs in CI on every push
(`backup-drill` job) against the migrated schema — a red job there means
backups cannot be trusted; fix before shipping anything else. Artifacts are
kept on failure (path printed).

---

## 5. Deployments

**Automated (C6):** every push to `develop`/`main` that passes the CI checks
runs the `deploy-vps` job in `.github/workflows/cd.yml`. It SSHes to the VPS
and runs `scripts/deploy-vps.sh`, which executes the procedure below against
one commit SHA — `git fetch` → checkout SHA → `pnpm install --frozen-lockfile`
→ shared build → `prisma migrate deploy` → `pnpm build` →
`systemctl restart spikeclips-api spikeclips-web` → health gate (polls
`/api/health/ready` until `"status":"ok"`, default 60 s).

- **Secrets to activate it** (job is a green no-op until both required ones
  exist): `VPS_HOST` and `VPS_SSH_KEY` (OpenSSH/PEM private key, real
  newlines); optional `VPS_USER` (default `root`), `VPS_PORT` (default 22),
  `VPS_DEPLOY_DIR` (default `/opt/SpikeClip`), `VPS_ENV_FILE` (env file
  sourced on the server before `migrate deploy` — must provide
  `DATABASE_URL`), `VPS_HEALTH_URL` (default
  `http://127.0.0.1:3001/api/health/ready`). The SSH user must be root or have
  passwordless `sudo` for `systemctl`.
- **Automatic rollback:** any failure after the checkout — install, migrate,
  build, restart, or a health gate that never turns `ok` — resets the repo to
  the previous SHA, rebuilds and restarts it, and re-gates health. Exit 1 =
  rolled back cleanly; exit 2 = rollback *also* unhealthy → manual
  intervention (job fails either way and dumps `systemctl`/`journalctl`
  output). The DB stays migrated: migrations are additive (expand/contract),
  so the previous release runs against the new schema.
- Run it by hand the same way:
  `DEPLOY_HOST=… DEPLOY_SHA=$(git rev-parse HEAD) scripts/deploy-vps.sh`
  (the deploy directory must be a pristine checkout — deploys use
  `checkout --force`).

Manual procedure (fallback, first-time setup, rollback drill):

```bash
git pull
pnpm install --frozen-lockfile
pnpm --filter @spikeclip/shared build
pnpm --filter @spikeclip/api exec prisma migrate deploy   # additive migrations only
pnpm build
sudo systemctl restart spikeclips-api spikeclips-web
curl -s http://127.0.0.1:3001/api/health/ready
```

Rules: migrations are **additive** (expand/contract); the API must run the
new code only after `migrate deploy` succeeds; a failed deploy = `git reset`
to the last good SHA + restart (the DB stays migrated — additive migrations
are backward compatible with the previous release).

---

## 6. Incident playbooks

### Pipeline stuck at a stage

1. `curl -s http://127.0.0.1:3001/api/health/ready` → are `queues` ok? Is the API
   log showing `Workers started (classes: ...)`?
2. Backlog on `spikeclip_queue_jobs{state="waiting"}`? Workers are down or
   the wrong class is selected. `WORKER_CLASSES` (unset = all classes) must
   include the class owning that queue (`network`, `compute`, `render`,
   `package` — see `docs/ARCHITECTURE.md` §4).
3. `state="active"` stuck (same value across scrapes) → a worker process
   died mid-job: `journalctl -u spikeclips-api --since "1 hour ago"`. BullMQ
   stalled-job recovery re-queues after the stall timeout; restart the API if
   it does not.
4. Stage state lives in **Postgres** (stage executions/artifacts) — Redis is
   never the source of truth. A resumed run continues from the last persisted
   artifact; you should never need to delete rows manually.

### Failed jobs

1. `spikeclip_queue_jobs{state="failed"}` increasing → find the error:
   `journalctl -u spikeclips-api | grep -i "failed"`.
2. Jobs retry with bounded exponential backoff (attempts per queue). After
   exhaustion the failure is persisted on the stage execution with the error
   payload — fix the cause (provider key, storage, disk) and re-trigger the
   stage from the project UI or by starting a new run.
3. Do not flush Redis to “clear” failures — job history is diagnostic data
   and BullMQ keys also hold the retention scheduler (see below).

### Workers not started

- Log line `Workers not started: <reason>`:
  - reason mentions Redis → fix Redis (§2) and restart the API.
  - reason mentions `WORKER_CLASSES` → the env var names an unknown class;
    correct it (valid: `network`, `compute`, `render`, `package`, `none`).
- Verify after fix: `Workers started (classes: ...)` + `Daily retention sweep
scheduled (17 4 * * * UTC)` (the retention scheduler only appears when the
  `package` class runs).

### Redis eviction / lost jobs (BullMQ requirement)

BullMQ requires **`maxmemory-policy noeviction`**. The API logs
`IMPORTANT! Eviction policy is allkeys-lru. It should be "noeviction"` when
misconfigured — jobs silently vanish under memory pressure.

```bash
docker compose exec redis redis-cli CONFIG SET maxmemory-policy noeviction
# make it permanent: add `maxmemory-policy noeviction` to the Redis config
# in docker-compose.yml (command: redis-server --maxmemory-policy noeviction ...)
docker compose exec redis redis-cli CONFIG GET maxmemory-policy
```

### Disk full

1. `df -h` → what grew? Usually one of:
   - **Backups**: lower `BACKUP_RETENTION_DAYS`, prune old dumps.
   - **Renders/local storage** (`CLIPS_DIR` / MinIO volume): the daily
     retention sweep purges source media at `RETENTION_SOURCE_DAYS` (30) and
     renders at `RETENTION_RENDER_DAYS` (90) after project deletion — check
     `RetentionRecord` rows for `lastError` if purges are failing.
   - **Docker**: `docker system df` then prune dangling images/volumes
     (never prune volumes you have not verified).
2. After freeing space: `docker compose ps` healthy, API health `ok`.

### Retention sweep failures

- Table `RetentionRecord` keeps `attempts` + `lastError` per deleted project
  (the sweep is idempotent per bucket and fail-soft per record).
- `SELECT projectId, attempts, lastError FROM "RetentionRecord" WHERE "purgedAt" IS NULL ORDER BY "deletedAt";`
- Fix the cause (storage credentials, disk) — the next daily run
  (`17 4 * * * UTC`) retries automatically; there is no manual re-trigger
  needed.

### Postgres down / connection saturation

1. `docker compose ps postgres`, `docker compose logs --tail 100 postgres`.
2. OOM? Raise the container limit or reduce API pool usage; restart order:
   Postgres healthy → `systemctl restart spikeclips-api`.
3. After recovery, confirm health `database: ok` and no sustained 5xx in
   `spikeclip_http_requests_total`.

### Provider / API-key incidents

- Transcription/LLM failures: check `MAX_MONTHLY_COST_USD` budget state and
  provider keys in the environment; failures surface on the stage execution
  with the provider error (zod-validated at the boundary — malformed provider
  output is rejected, not trusted).

### Budget exhausted — HTTP 402 `BUDGET_EXCEEDED` (C3c)

- **Symptom:** transcription requests, scene generation and render creation
  return `402` (`code: BUDGET_EXCEEDED` on `/api/v1/**`, `message` on legacy
  routes). No job is enqueued; nothing is broken.
- **Cause:** month-to-date estimated spend (FR-019 cost table) has reached
  `MAX_MONTHLY_COST_USD`, OR the value is invalid, OR the usage ledger could
  not be read — all three deny by design (fail-closed), never "unlimited".
- **Fix:** raise `MAX_MONTHLY_COST_USD` and restart the API, or wait for the
  reset (1st of each UTC month), or check `USAGE_COST_TABLE_JSON` if the
  estimate itself looks wrong. A `misconfigured` denial means the env value
  is not a finite non-negative dollar amount — correct it and restart.
- **Verify:** restart the API, re-issue the request, and confirm it returns
  200/201/202 again; the API log line
  `Monthly budget reached: <used>/<cap> micros` states the exact numbers
  that caused the denial.
- **Rates** live in `packages/shared/src/usage/cost-estimate.ts`
  (versioned, overridable via `USAGE_COST_TABLE_JSON`); the cap compares
  against the same table the usage report shows, so
  `GET /api/projects/:id/usage` and the cap can never disagree.

---

## 7. Secret rotation

| Secret                                   | Rotation effect                                         | Procedure                                                                                                                                                                                                   |
| ---------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLIP_SIGNING_SECRET`                    | old signed URLs stop verifying                          | Set `CLIP_SIGNING_SECRET=<new>` **and** `CLIP_SIGNING_SECRET_PREVIOUS=<old>` (comma-separated list) → restart. Issue a second new secret and drop the previous one once old URLs expire (TTLs are minutes). |
| `JWT_SECRET` / `BETTER_AUTH_SECRET`      | **all sessions invalidated** (users must sign in again) | Rotate in a maintenance window; restart API.                                                                                                                                                                |
| `TOKEN_ENCRYPTION_KEY`                   | previously stored YouTube tokens become undecryptable   | Rotate only together with re-connecting YouTube accounts (users re-run `/api/youtube/connect`).                                                                                                             |
| `METRICS_TOKEN`                          | old scrape credentials stop (401)                       | Update the Prometheus `credentials_file` and the env in the same window; restart API.                                                                                                                       |
| `STRIPE_*`, `GOOGLE_*`, `RESEND_API_KEY` | provider-side                                           | Rotate at the provider, update env, restart API.                                                                                                                                                            |

Secrets live only in environment files / secret managers — never in git, logs
or audit events.

---

## 8. Logs and error tracking

- **API/web:** `journalctl -u spikeclips-api -f` (prod), terminal (dev).
  Structured events include the stage/job identifiers needed to correlate.
- **Infra:** `docker compose logs -f postgres redis minio`.
- **Sentry:** set `SENTRY_DSN` (+ `SENTRY_ENVIRONMENT`) to receive grouped
  5xx/uncorrelated exceptions with release context. Without it, errors are
  log-only.
- **Audit trail:** sensitive operations are append-only in the audit table
  (`GET /api/organizations/:id/audit` for owners/admins); retention keeps them
  `RETENTION_AUDIT_DAYS` (365).

---

## 9. Routine verification (weekly)

```bash
./scripts/backup-drill.sh          # backup → restore → verify (also runs in CI)
curl -s http://127.0.0.1:3001/api/health/ready
curl -s -H "Authorization: Bearer $METRICS_TOKEN" http://127.0.0.1:3001/api/metrics | grep spikeclip_build_info
docker compose ps                   # all healthy
df -h                               # disk headroom
journalctl -u spikeclips-api --since "24 hours ago" | grep -ci error
```

Everything above must be green before calling a release healthy.
