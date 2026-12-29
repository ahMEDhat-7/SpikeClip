# SpikeClip — Local Playwright Acceptance Checklist

This checklist is for the local browser acceptance pass. It supplements automated CI; it does not replace real-provider staging verification.

## Before testing

1. Pull `feat/frontend-production-readiness` (PR #69) and install workspace dependencies.
2. Start the local API and web app using the repository's normal development workflow.
3. Confirm PostgreSQL, Redis, and object storage are healthy.
4. Use a disposable test account and a project with media you are authorized to process.
5. Keep browser console errors, failed requests, and screenshots for every failure.

## Stable selectors

| Surface | Selector |
|---|---|
| Project workspace | `[data-testid="project-workspace"]` |
| Project error state | `[data-testid="project-error"]` |
| Project retry action | `[data-testid="project-retry"]` |
| Source rail | `[data-testid="project-sources"]` |
| Pipeline panel | `[data-testid="project-pipeline"]` |
| Moment board | `[data-testid="project-moments"]` |
| Delivered clips | `[data-testid="project-delivered-clips"]` |
| Export packages | `[data-testid="project-export-packages"]` |
| Editor workspace | `[data-testid="editor-workspace"]` |
| Editor preview | `[data-testid="editor-preview"]` |
| Render status | `[data-testid="render-job-status"]` |

Prefer role, label, and accessible-name locators for user interactions. Use these selectors to anchor sections and assert stable page state.

## P0 acceptance journeys

- [ ] **Authentication/session:** sign in, refresh the page, sign out, verify protected-route behavior, and simulate an expired session. Confirm a transient profile API failure does not silently sign the user out.
- [ ] **Project recovery:** open a valid project, force the details request to fail, verify the error state and retry action, then restore the API and retry successfully.
- [ ] **Source and rights:** verify source URL validation; source addition remains disabled until rights acknowledgement; failed rights recording gives a recoverable and truthful message.
- [ ] **Original-media upload:** upload an authorized supported file; verify progress, invalid/oversized file rejection, cancellation, and retry behavior. A cancelled one-shot upload restarts from the beginning; it is not resumable.
- [ ] **Pipeline:** start a run once, verify duplicate-start protection, refresh while active, navigate away/back, and confirm persisted state is recovered. Verify cancel and terminal failure states.
- [ ] **Moment review:** verify source timestamps, evidence/provenance labels, selection, clear/select-all, and no fabricated retention metric when analytics are unavailable.
- [ ] **Editor:** switch clips, edit captions/crop/timeline, save, refresh, verify revision persistence, exercise conflict recovery, and ensure obsolete reads do not overwrite the current clip.
- [ ] **Render/QA:** start render, refresh while running, verify status recovery, inspect QA warning/failure states, and download only after a validated completed render.
- [ ] **Export:** create a package, refresh while queued/running, verify completion and signed download; test expired/missing artifact and access-denied responses.
- [ ] **Organizations:** exercise owner/admin/member/viewer permissions, invitations, revoked/expired invitations, and cross-organization denial.

## Responsive, locale, and accessibility matrix

- [ ] Mobile viewport (320–390 px), tablet (768 px), laptop (1280 px), wide desktop (1440+ px).
- [ ] English and Arabic across public pages, project workspace, editor, dialogs, upload, and export.
- [ ] Light and dark themes; refresh and route transitions preserve the selected theme/locale.
- [ ] Keyboard-only navigation, visible focus, dialog focus containment/restoration, Escape behavior, and no keyboard traps.
- [ ] Screen-reader names for icon-only controls, form error association, progress announcements, and meaningful status announcements.
- [ ] Reduced-motion preference does not hide content or delay actions.
- [ ] No horizontal overflow, hydration errors, uncaught console errors, or failed same-origin API requests on the critical journeys.

## Record each finding

For every failure, capture the route, viewport, locale/theme, user role, reproduction steps, expected/actual result, console error, failing request/status, and screenshot. Do not mark a journey verified from mocked UI state alone.
