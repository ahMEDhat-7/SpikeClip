# Responsive Test Results

Evidence date: 2026-12-16. Tooling: Playwright MCP (real browser navigation/resize/evaluate/screenshots) + Chrome DevTools MCP. Dev server: Next.js 16.3.5 Turbopack (`pnpm dev:web`) on http://localhost:3000 with local API running. Screenshots were captured during the session but intentionally removed from the repository; all PASS rows below are written records of live browser probes, not claims backed by retained image artifacts.

## Viewport matrix (public routes)

Routes checked by automated overflow probe (Playwright evaluate: `scrollWidth-clientWidth`, plus text/image overflow scan): `/`, `/about`, `/features`, `/pricing`, `/login`, `/terms`, `/privacy`.

| Viewport | / | /about | /features | /pricing | /login | /terms | /privacy | Notes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| 320x568 | PASS | PASS | PASS | PASS | PASS | PASS | PASS | No horizontal overflow detected. Mobile header/menu verified manually (menu opens, no page overflow). |
| 375x812 | PASS | PASS | PASS | PASS | PASS | PASS | PASS | Baseline screenshots captured. |
| 390x844 | PASS | PASS | PASS | PASS | PASS | PASS | PASS | Mobile menu open verified (44px targets, no overflow). |
| 430x932 | PASS | PASS | PASS | PASS | PASS | PASS | PASS | No overflow detected. |
| 640x960 | PASS | PASS | PASS | PASS | PASS | PASS | PASS | No overflow detected. |
| 768x1024 | PASS | PASS | PASS | PASS | PASS | PASS | PASS | Baseline screenshots captured. |
| 1024x1366 | PASS | PASS | PASS | PASS | PASS | PASS | PASS | No overflow detected. |
| 1280x720 | PASS | PASS | PASS | PASS | PASS | PASS | PASS | No overflow detected. |
| 1440x900 | PASS | PASS | PASS | PASS | PASS | PASS | PASS | Baseline screenshots captured. |
| 1920x1080 | PASS | PASS | PASS | PASS | PASS | PASS | PASS | No overflow detected. |

## Authenticated routes (real account)

Account created via real sign-up form (`audit-mxq68l0j@example.test`, local dev). No credentials fabricated.

| Route | Desktop 1440x900 | 390x844 | 320x568 | Notes |
|---|---|---|---|---|
| /projects (empty) | PASS (baseline) | PASS (overflow probe) | PASS (overflow probe) | "No projects yet" empty state; header/actions visible. |
| /projects (with project card) | PASS | PASS (overflow probe) | PASS (overflow probe) | Card has keyboard role/link + focusable. |
| /projects/:id (detail) | PASS (baseline) | PASS (overflow probe) | PASS (overflow probe) | Source/Analyze/Scenes/Export stepper renders. |
| /projects/:id/studio | PASS (baseline) | PASS (overflow probe) | PASS (overflow probe) | Real "preparing/loading" / guarded state reached; no overflow. Full populated studio blocked (no processed media). |
| /projects/:id/editor | PASS (baseline) | PASS (overflow probe) | PASS (overflow probe) | Real "No clips yet" state. |
| /profile | PASS (baseline) | PASS (overflow probe) | PASS (overflow probe) | |
| /organizations | PASS (baseline) | PASS (overflow probe) | PASS (overflow probe) | |

## Interaction checks (Playwright)

| Check | Result | Evidence |
|---|---|---|
| Desktop nav links render and route correctly | PASS | Playwright navigation across public pages. |
| Mobile menu opens/closes, aria-expanded toggles | PASS | 390px: menu opened (expanded=true), links visible; 320px menu open screenshot. |
| Mobile menu items >= 44px touch target | PASS (after fix) | Measured 44px heights at 390px after fix (was 31.5px before). |
| No horizontal overflow at 320px home (with menu open) | PASS | `overflow: 0`, navW 277 within 320 viewport. |
| Keyboard focus visible style present | PASS (code + computed) | `:focus-visible` outline rule in `globals.css`; Playwright stylesheet probe found focus-visible rule. |
| Auth gate | PASS (existing) | Protected routes redirect/require auth; verified by real sign-in flow. |
| Project create flow (real) | PASS | Created "Audit Demo Project" through UI; redirected to `/projects/:id`. |

## Not fully tested / blocked
- Landscape-specific matrix (only portrait widths were systematically probed; no dedicated landscape run).
- Studio/editor with populated media/timeline (needs processed pipeline output).
- Real YouTube analysis/export end-to-end (requires external YouTube/media processing and is outside safe automated mutation for this audit).
