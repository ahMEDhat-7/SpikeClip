# Implementation Roadmap

## Guiding rule

Do not begin feature implementation before repository audit and architecture decisions. Work in small vertical slices, each with acceptance tests and working software.

## Phase 0 — Repository audit and product foundation

Deliverables:
- Repository audit.
- Existing feature parity map.
- Current auth migration analysis.
- Data model and pipeline contract review.
- Design tokens and component inventory.
- Risk register.
- P0 scope confirmation.

Exit criteria:
- No unknown critical dependency.
- Migration plan approved.
- Open decisions for P0 resolved.

## Phase 1 — Identity, tenancy and project foundation

- Better Auth integration spike.
- Session guard and trusted actor context.
- Authorization/ownership policy.
- Project/source records.
- Rights assertion.
- Project create/list/detail APIs.
- Dashboard and new-project UI.
- Audit logs.

Exit criteria:
- Auth flows tested.
- Cross-user access tests pass.
- Project creation works end-to-end.

## Phase 2 — Source and media pipeline

- Source validation.
- Authorized acquisition provider.
- Media asset records.
- Private object storage.
- FFprobe and preparation worker.
- Proxy, audio and thumbnails.
- Job lifecycle and retry behavior.

Exit criteria:
- Valid source becomes PreparedMediaPackage.
- Interrupted job resumes safely.
- No public source asset exposure.

## Phase 3 — Content intelligence

- ASR provider interface.
- Arabic/English transcript.
- Word/sentence timestamps.
- Diarization provider.
- Scene/visual provider.
- ContentMap persistence.
- Evaluation corpus and quality reports.

Exit criteria:
- ContentMap is reproducible/versioned.
- Arabic/English acceptance corpus passes agreed thresholds.

## Phase 4 — Discovery and ranking

- Heatmap adapter when available.
- Semantic discovery.
- Narrative discovery.
- Audio/visual discovery.
- Candidate consolidation.
- Ranking configuration.
- Assisted candidate review UI.

Exit criteria:
- Discovery works without heatmap.
- Human evaluation benchmark exists.
- Scores explain evidence.

## Phase 5 — Clip optimization and production

- Boundary optimizer.
- Composition P0.
- Caption engine.
- EDL v1.
- Basic editor.
- Rendering adapter.
- QA engine.

Exit criteria:
- A selected candidate becomes a valid vertical video.
- EDL edits do not rerun upstream analysis.
- QA failure/retry path works.

## Phase 6 — Export and product polish

- Individual downloads.
- ZIP packages.
- Signed URLs.
- Project library.
- Progress/recovery UI.
- Usage instrumentation.
- Operational dashboards/runbooks.

Exit criteria:
- Complete automatic and assisted user journeys pass E2E tests.

## Phase 7 — Professional production

- Brand kits.
- Advanced smart reframing.
- Multi-speaker layouts.
- Advanced captions.
- Music and transitions.
- Organization/team UX.
- Cost visibility and usage controls.

## Phase 8 — Future distribution

- Official platform APIs.
- Connected account scopes.
- Platform-specific validation.
- Publishing status and analytics.
- Scheduling.

## Definition of done for each feature

- PRD requirement mapped.
- Spec and API/schema updated.
- Tests added (unit/integration/E2E as appropriate).
- Authorization tests included.
- Error and retry states designed.
- Telemetry and logs added.
- Documentation updated.
- No secrets or unsafe commands.
- Typecheck/lint/test/build pass for affected workspace.
- Reviewer findings resolved or documented.
