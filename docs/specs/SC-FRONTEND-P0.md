# S-C — Frontend P0 gaps (progress, wizard, export, render, handoff)

**Status:** ✅ Implemented + verified
**Depends on:** S-B (`docs/specs/SB-PIPELINE-ORCHESTRATOR.md`) for the run API and settings.

**Verification (2026-12-20):** `pnpm lint` (3/3), web jest 32 suites / 194 tests
(baseline 27/160 + 34 new), API jest 526/526, API e2e 14/140, Playwright 9/9
(baseline 8 + 1 new `/projects` redirect), `pnpm build` (3/3), `pnpm repo-map`,
depcruise 0 errors / 141 warnings (baseline 144).

## Why

The backend (Tier A–C + S-B) ships the pipeline run API, project settings,
export packages, render jobs with SSE progress, and signed downloads — none of
which have a UI. This slice closes the user-facing gaps found in the gap
analysis without touching working subsystems.

## Scope

### C1 — `callbackUrl` sanitization (open-redirect fix)

- New `apps/web/src/lib/callback-url.ts`: `sanitizeCallbackUrl(raw, fallback)`.
  Accepts only same-origin paths: must start with a single `/`, must not start
  with `//` or `/\`, must not contain `:` (scheme), backslash or control
  characters, and is length-capped. Anything else → `fallback`.
- Used by `middleware.ts` (login redirect) and `login/page.tsx` (post-login
  navigation + Google `callbackURL`), replacing the inline
  `startsWith("/") && !includes("://")` checks that let `//evil.com` through.

### C2 — middleware protects the real app routes

- `protectedRoutes` gains `/projects` and `/organizations` (they currently are
  not gated: an anonymous visitor gets a page that only fails later with API
  401s instead of a login redirect carrying `callbackUrl`).
- Matcher updated to match. `/invite/[token]` stays public (the API enforces
  auth on accept).

### C3 — 401 session-expiry recovery

- Shared `redirectToLogin()` in `lib/callback-url.ts`: no-op on `/login`,
  otherwise `window.location.assign("/login?callbackUrl=" + current
  path+search)`.
- `ProjectApiClient.fetchJson` and `EditApiClient.request` call it on 401 so an
  expired session recovers to the login page with the return path instead of
  surfacing `HTTP 401` dead-ends. Auth routes (`/api/auth/`) are excluded.

### C4 — scene → editor `clipId`/`sceneId` handoff

- Project detail pushed `?sceneId=` but the editor only read `clipId`, so
  "Open editor" from a scene silently opened `clips[0]`.
- Editor now resolves: `clipId` param → else `sceneId` param (clip whose
  `sceneId` matches) → else `clips[0]`. Project page passes `clipId` when the
  scene already has a clip, `sceneId` otherwise.

### C5 — pipeline progress screen (project detail)

- New `usePipelineRuns(projectId)` hook + `PipelineRunPanel` component:
  - **Start** a run for a selected source (POST, idempotencyKey per click),
    402 budget / 403 rights errors surfaced as toasts.
  - Run history (newest first) with the full stage rail: status badge per
    stage, attempts, current-stage highlight, error message.
  - Live progress: polls `GET .../pipeline-runs/:runId` every 2 s **while a
    run is active**, stops when terminal (polling fallback per ARCHITECTURE
    §8; run-level SSE is deferred — progress still lands well within the PRD's
    5 s budget).
  - **Cancel** button for active runs.
- Client methods added to `ProjectApiPort` + `ProjectApiClient`:
  `listRuns`, `startRun`, `getRun`, `cancelRun`.

### C6 — project settings wizard

- "New Project" dialog gains PRD §10 production settings: automation mode,
  language, clip count (1–20), duration profile, content objective. Sent as
  `settings` on create (zod-validated server-side by B2; unknown values → 400
  shown as a toast).
- Project detail gains a **Settings** card: current values inline, edit →
  `PUT /projects/:id` with `settings` (merge-over-current server-side).

### C7 — export package dialog (FR-017)

- New `ExportPackagesCard` on project detail: list packages (status, file
  count, bytes, created), **Create package** (POST; queued → packaged),
  **Download** (POST `:exportId/download` → signed URL → open). Disabled with
  an explanatory line when the project has no completed renders.

### C8 — render lifecycle UI (FR-015)

- Editor render action now tracks the job: subscribes to the existing
  `GET /api/v1/clips/:clipId/renders/:renderId/events` SSE (with 2 s polling
  fallback), shows status/progress/QA outcome, and offers a **Download**
  button (302 signed URL route) when `completed`. Previously the button only
  printed "queued" and the user had no way to fetch the file.

### C9 — editor autosave

- Pending commands auto-save after 1.5 s of inactivity (same code path as the
  Save button: batched revisions, conflict → reload). Manual Save stays; the
  badge shows "autosaving…". Guarded so it never runs while another save or
  seeding/render operation is in flight.

## Non-goals

- Run-level SSE endpoint (polling is the ARCHITECTURE §8 fallback).
- Playwright coverage beyond the middleware redirect addition (unit + existing
  suites carry the rest).
- Studio/studio-legacy surfaces, brand kits, organization UI.

## Tests

- **web jest:** `callback-url.test.ts` (rejects `//evil.com`, `/\`, `http:`,
  backslash, control chars, overlong; accepts `/projects/x?y=1`); pipeline
  panel renders rail + start/cancel wiring (mocked hook); export card
  create/download wiring; editor `sceneId` resolution; autosave fires once
  after idle and not while saving.
- **Playwright:** unauthenticated `/projects` redirects to
  `/login?callbackUrl=/projects` (extends the existing middleware test).
- Existing suites must stay green (web 27/160 baseline, e2e API 14/140,
  Playwright 8/8).

## Docs updated

- This spec.
- `docs/PIPELINE-SPECIFICATION.md` §16.1: note the run-progress UI contract
  (polling cadence) if not already covered.
