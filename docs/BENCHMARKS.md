# SpikeClip — Performance Benchmarks

**Status:** C7 (Tier C, audit S-8) — closes the "performance targets (PRD §12)
never benchmarked" finding. Re-run on the staging VPS before go-live
(`docs/GO-LIVE-CHECKLIST.md` §4).

## 1. Method

`scripts/bench-api.sh` measures real HTTP wall-clock latency against a
**running API** through the same guards production traffic sees (Better Auth
session cookie + `ThrottlerGuard`); nothing is mocked and no app code changes
to run it.

- 2 warm-up requests per endpoint (connection reuse / JIT), then **30 timed**
  requests per endpoint; percentiles are nearest-rank (p95 = 29th sample).
- Endpoints: `GET /api/health` (unauthenticated baseline),
  `GET /api/projects` (authenticated read), `POST /api/projects`
  (authenticated create — the PRD §12 target) with full cleanup afterwards.
- The script exits non-zero only on auth/preflight failure; every timed
  response's status code is counted in the `non-2xx` column (must be 0).

```bash
BASE_URL=http://127.0.0.1:3001 scripts/bench-api.sh     # local / VPS
BENCH_ITERATIONS=30 BASE_URL=https://staging.example scripts/bench-api.sh
```

Constraint: the API's default throttle tier is **100 req/min per route per
IP**, so keep `BENCH_ITERATIONS ≤ 30` in one run (the script already stays
under the cap; cleanup retries once after the window if it trips).

## 2. Baseline — 2026-12-17, dev machine

Environment: Intel i5-8250U (4C/8T), 23 GiB RAM, Linux 6.8, Node v26.15.0,
Postgres 15 + Redis 8 in Docker (1.0 / 0.5 CPU limits), single API process
(`pnpm dev`), warm local database.

| Endpoint | n | p50 (ms) | p95 (ms) | max (ms) | non-2xx |
|---|---:|---:|---:|---:|---:|
| `GET /api/health` | 30 | 3.5 | 4.1 | 4.2 | 0 |
| `GET /api/projects` | 30 | 6.7 | 57.6 | 89.4 | 0 |
| `POST /api/projects` | 30 | 45.4 | **111.7** | 166.9 | 0 |

**PRD §12 target check:** project-creation p95 < 500 ms (excluding external
provider calls — the endpoint makes none) → **111.7 ms, met with ~4.5×
headroom** on laptop-class hardware. A VPS should be equal or better; re-run
there to confirm (§4).

## 3. PRD §12 target status

| PRD §12 target | Status | Evidence / procedure |
|---|---|---|
| Project-creation API p95 < 500 ms (excl. providers) | ✅ measured, met (111.7 ms) | `scripts/bench-api.sh` (§2) |
| Progress updates visible within 5 s of stage changes | 🟡 mechanism verified, not load-benchmarked | Progress ships over SSE (`ARCHITECTURE` §8) with DB-persisted stage state; verify once on staging by watching a real run (event arrives ≤ 5 s after a stage transition) |
| UI remains responsive during processing | 🟡 covered by CI | Playwright browser suite (`e2e-ui` job) exercises the dashboard while queues exist; no dedicated profiling |
| 60-minute source processed asynchronously (no fixed SLA) | 🟡 procedure defined, needs staging run | On staging: submit an authorized ≥ 60-min source, confirm stage-by-stage progress, no HTTP request held open, pipeline completes and exports (this is the same smoke test as `GO-LIVE-CHECKLIST` §4) |
| Render throughput/concurrency measured per worker hardware | ⏳ requires VPS + real media | Run a single render on the VPS, record wall time + `spikeclip_*` metrics (`RUNBOOK` §3), then set `CLIP_WORKER_CONCURRENCY` to keep CPU headroom; document the number here |

## 4. Re-running on staging (required before go-live)

1. Copy the repo checkout the deploy uses and run
   `BASE_URL=http://127.0.0.1:3001 scripts/bench-api.sh` **on the VPS**
   (loopback avoids nginx/TLS in the measurement).
2. Paste the table into §2 with the date and hardware line, replacing this
   baseline or appending below it.
3. Expected: p95 ≤ baseline. Investigate before GO if project creation
   exceeds 500 ms p95 or any `non-2xx` appears (a `429` means the throttle
   cap was hit — lower `BENCH_ITERATIONS`).

## 5. Findings fixed along the way (why the first run failed)

The first benchmark run (pre-fix) could not complete: requests began
returning **429 after ~20 per route**. Root cause (audit S-8 finding, fixed
in C7): `ThrottlerModule.forRoot` had two entries — `global` (100/min) and
`auth` (20/min) — and throttler v6 enforces **every** entry on **every** route,
so the effective cap was 20 req/min everywhere, while every
`@Throttle({ default: … })` override (studio, jobs) and the Stripe webhook's
`@SkipThrottle()` were **inert** (no entry was named `default`, which is the
name decorators bind by). `/api/auth/*` never passed through the guard at all
(Express middleware) — it is protected by Better Auth's built-in limiter in
production (3/10 s on credential endpoints).

Fix: a single `default` tier of 100 req/min (`apps/api/src/app.module.ts`),
regression-tested in the `health`, `jobs` and payments e2e suites; documented
in `SECURITY-AUTH.md` §1 "Rate limits". §2 above was measured after the fix.
