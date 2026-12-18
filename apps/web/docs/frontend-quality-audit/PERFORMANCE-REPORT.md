# Performance Report

## Method
- Chrome DevTools MCP: `performance_start_trace` (reload + autoStop) for `/` and `/projects`.
- Lighthouse MCP attempts were made for mobile/home but the MCP call failed to return a usable report in this session (`lighthouse_audit` errored / no report payload). Performance evidence below is based on DevTools traces + observed build/lint/test behavior.

## Traces (local dev server, Turbopack)

| Page | Trace | LCP | CLS | TTFB | Render delay | Notes |
|---|---|---:|---:|---:|---:|---|
| `/` (desktop reload trace) | Captured in session; trace file intentionally removed from repo | 786 ms | 0.00 | 157 ms | 629 ms | Good LCP/CLS in dev trace; value documented, not reproducible from a retained artifact. |
| `/projects` (desktop reload trace) | Captured in session; trace file intentionally removed from repo | 508 ms | 0.00 | 39 ms | 469 ms | Good LCP/CLS in dev trace; value documented, not reproducible from a retained artifact. |

Insight summaries (from DevTools): LCP breakdown shows render delay dominant (no server-response throttling in trace). CLS stable (0.00).

## Build / bundle (production build)

`pnpm --filter @spikeclip/web build` (Next.js 16.3.5 Turbopack) succeeded.

Notable First Load JS (from build output):
- `/projects/[projectId]` 286 kB (largest page; heavy project detail/editor dependencies)
- `/projects/[projectId]/editor` 254 kB
- `/projects` 243 kB
- `/profile` 244 kB
- `/organizations/[id]` 248 kB
- `/projects/[projectId]/studio` 245 kB
- shared chunks include large vendor chunk (~220 kB) and media chunk (~211 kB)

## Findings

| ID | Severity | Finding | Evidence | Recommendation / action |
|---|---|---|---|---|
| PERF-001 | P2 | Large client JS on app routes (240-286 kB first load). | Next build route sizes. | Audit route-level code splitting for project/editor/studio; lazy-load heavy panels/editors where safe. Not changed (behavior risk). |
| PERF-002 | P2 | Vercel analytics/insights scripts were blocked by CSP (wasted blocked requests, missing intended telemetry). | Console/CSP errors before fix; network entries showed vercel scripts. | Fixed in CSP (`next.config.ts`). Verified no console errors after restart. |
| PERF-003 | P3 | `overflow-x: hidden` on html/body can mask layout-shift/overflow bugs. | `globals.css` (pre-existing). | Remove only after full overflow revalidation; kept because matrix showed no overflow. |
| PERF-004 | P3 | Dev trace only (not production/Lighthouse). | Lighthouse MCP call did not produce report artifact. | Run Lighthouse in CI/browser manually for production build before release. |

## Not measured
- Production-hosted Core Web Vitals (LCP/INP/CLS field data).
- Lighthouse report artifact (tool failure this session).
- INP under real interaction load beyond basic clicks.
