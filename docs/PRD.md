# SpikeClip — Product Requirements Document

**Document status:** Baseline PRD for engineering specification  
**Product:** SpikeClip  
**Category:** AI-assisted video repurposing and short-form production  
**Primary input:** Authorized existing YouTube videos  
**Initial output:** Downloadable short-form video assets and publishing packages  
**Initial languages:** Arabic and English

---

## 1. Executive summary

SpikeClip is a web-based, general-purpose video repurposing platform that converts authorized long-form YouTube videos into multiple short-form videos suitable for formats such as YouTube Shorts, Instagram Reels and TikTok.

The platform combines:
- Source ingestion and media preparation.
- Multimodal content understanding.
- Audience-retention and replay signals when available.
- Semantic, audio, visual and narrative moment discovery.
- Candidate ranking and context-aware clip boundary optimization.
- Automatic vertical composition and smart reframing.
- Arabic/English transcription and caption generation.
- Deterministic editing plans.
- Browser and server rendering paths.
- Automated technical, visual and content quality assurance.
- Secure downloads and export packages.

SpikeClip supports two production modes:
1. **Automatic:** the system discovers, ranks, edits, validates and exports clips with minimal user intervention.
2. **Assisted:** the user reviews moments and edits clips before export.

The product is not limited to podcasts. It must support a broad range of YouTube genres through a shared pipeline and genre-aware analysis strategies.

## 2. Product vision

**Turn long-form content into high-quality short-form content with minimal manual work, without losing the meaning, context or visual quality of the original.**

### 2.1 Product promise

A user provides an authorized YouTube source, selects a production profile, and receives multiple contextually complete, professionally edited vertical clips that can be downloaded individually or as a package.

### 2.2 Product principles

1. **Content quality over clip quantity.** Do not create clips merely to satisfy a count.
2. **Context before virality.** A clip must make sense without requiring the entire source video.
3. **Evidence-backed AI.** AI-generated claims, scores and moments must be traceable to source timestamps and evidence.
4. **Deterministic production.** AI proposes structured edit decisions; rendering executes a versioned edit plan.
5. **Human control.** Every automated decision that materially affects the clip should be reviewable and correctable.
6. **Recoverability.** A failed stage should not require restarting completed work.
7. **Provider independence.** AI, ASR, storage and rendering providers must be replaceable behind interfaces.
8. **Rights-aware processing.** The platform must not imply that public availability equals permission to download or repurpose.
9. **Bilingual by design.** Arabic directionality, shaping and code-switching are first-class requirements.
10. **Incremental evolution.** Preserve existing SpikeClip capabilities when they are sound.

## 3. Confirmed product decisions

| Decision | Confirmed value |
|---|---|
| Primary users | Individuals, professional creators, agencies |
| Automation | Both fully automatic and assisted |
| Post-rendering in initial release | Download only |
| Content coverage | General YouTube genres |
| Languages | Arabic and English |
| Source | Existing YouTube videos |
| Rights assumption | Primarily owned videos or videos with permission |
| Initial output | Vertical short-form clips and associated assets |
| Authentication | Better Auth selected |
| Engineering workflow | OpenCode CLI with interchangeable HY4 and Big Pickle models, project-specific skills and commands |

## 4. Goals and non-goals

### 4.1 Goals

- Reduce the time and manual effort required to produce short-form clips.
- Identify useful moments using multiple signals rather than relying on one heuristic.
- Produce clips with complete ideas, natural boundaries and accurate captions.
- Support both Arabic and English.
- Provide a high-quality vertical composition for different source genres.
- Provide a professional editing experience for corrections.
- Make every stage observable, recoverable and independently testable.
- Allow creators and agencies to manage projects and assets securely.
- Produce downloadable, organized assets with source and processing provenance.

### 4.2 Non-goals for initial release

- Direct publishing to TikTok, Instagram or YouTube.
- Social scheduling and account analytics.
- AI-generated replacement footage or synthetic B-roll.
- AI voice cloning or dubbing.
- Full nonlinear editor parity with professional desktop editing software.
- Automatic removal of copyright protections or DRM.
- Downloading content where acquisition is not authorized.
- Guaranteed virality or guaranteed engagement outcomes.
- Native mobile applications.

## 5. Target users and personas

### 5.1 Individual creator
Needs a simple way to turn their own long videos into several shorts. Values ease of use, speed, sensible defaults and predictable costs.

### 5.2 Professional creator
Publishes frequently and needs higher quality, more control, reusable styles, brand assets and reliable batch processing.

### 5.3 Agency / creator team
Manages multiple clients, channels and projects. Needs organization-level separation, member roles, invitations, shared brand kits, usage visibility and secure asset access.

## 6. Core user journeys

### Journey A — Automatic project
1. Sign in.
2. Create a project.
3. Paste a YouTube URL.
4. Confirm rights to process the content.
5. Configure language, clip count, duration and output profile.
6. Select Automatic mode.
7. Start processing.
8. Observe pipeline progress and stage status.
9. Review generated clips when ready.
10. Download a clip or complete package.

### Journey B — Assisted project
1. Complete source setup.
2. Select Assisted mode.
3. Wait for content analysis and candidate discovery.
4. Review ranked candidates, transcript evidence and source timestamps.
5. Select, reject or adjust candidates.
6. Optimize clip boundaries.
7. Open selected clips in the editor.
8. Adjust crop, captions, composition, brand and audio.
9. Render and validate.
10. Download.

### Journey C — Agency workspace
1. Create or join an organization.
2. Invite collaborators.
3. Assign organization roles.
4. Create client/project workspaces.
5. Reuse brand kits.
6. Manage project access.
7. Review processing and storage usage.
8. Export client deliverables.

## 7. Functional requirements

Priority definitions:
- **P0:** required for initial usable release.
- **P1:** professional production release.
- **P2:** advanced studio/future release.

### FR-001 — Accounts and authentication [P0]
- Users can register and sign in using supported Better Auth methods.
- Users can verify email and reset passwords.
- Users can sign in with Google when configured.
- Users can view and revoke sessions.
- Protected pages and APIs require valid sessions.
- User-owned resources must not be accessible by guessing IDs.
- Organization membership and role checks must be enforced server-side.

### FR-002 — Organization and team access [P1]
- Users can create organizations.
- Owners/admins can invite members.
- Members can accept/reject invitations.
- Roles and permissions govern project, brand and member administration.
- A user can belong to multiple organizations.
- Personal projects remain separate from organization projects.
- Organization deletion and member removal must have explicit ownership/data-retention behavior.

### FR-003 — Project creation [P0]
- User can create a project from a supported YouTube URL.
- Project has a name, owner, source, configuration, mode and status.
- Project can be renamed, archived and deleted according to retention rules.
- Duplicate sources are detected and user is offered reuse or a new run.
- Project creation is fast and does not block on media acquisition.

### FR-004 — Source validation [P0]
- Validate URL and platform identifier.
- Resolve metadata when accessible.
- Check availability and media constraints.
- Record rights confirmation, user, timestamp and policy version.
- Distinguish metadata availability from media acquisition permission.
- Return actionable errors for unavailable, private, region-restricted or unsupported sources.
- Do not bypass DRM or access controls.

### FR-005 — Media acquisition [P0]
- Acquire media only through authorized, policy-compliant means.
- Support a provider abstraction.
- Preserve source provenance and checksums.
- Handle interrupted acquisition, storage failure and corrupt files.
- Never overwrite the original acquired asset with derivatives.

### FR-006 — Media preparation [P0]
- Probe streams and codecs.
- Extract audio.
- Generate proxy media.
- Generate poster and timeline thumbnails.
- Detect shot boundaries where supported.
- Preserve original timeline mapping and synchronization.
- Record technical metadata.

### FR-007 — Content understanding [P0]
- Generate transcript with timestamps.
- Support word-level timestamps when provider supports it.
- Detect Arabic/English language and code-switching.
- Support speaker diarization when audio quality allows.
- Detect scenes and shots.
- Analyze visual frames for people, objects, screen content and OCR when relevant.
- Generate topics, chapters and key points.
- Store model/provider/version provenance.
- Every semantic moment must link to evidence and source time ranges.

### FR-008 — Moment discovery [P0]
- Discover candidates using semantic, narrative, audio and visual evidence.
- Use audience-retention/heatmap data when legitimately available.
- Discovery must still work when heatmap data is absent.
- Preserve evidence from each discovery strategy.
- Allow overlapping candidates until candidate consolidation.
- Support broad video genres through configurable analysis strategies.

### FR-009 — Candidate ranking [P0]
- Score hook strength, standalone value, narrative completeness, information value, emotional engagement, visual/audio engagement, context dependency and redundancy.
- Scoring weights are configurable and versioned.
- Ranking must provide human-readable explanations and supporting evidence.
- Ranking can vary by content objective: educational, entertainment, storytelling, engagement, promotional or general.
- Do not promise virality.

### FR-010 — Candidate review [P0]
- Display ranked candidate cards with thumbnails, titles, duration, source timestamps and score breakdown.
- Preview source segment.
- Show transcript excerpt and context.
- Select/deselect candidate.
- Adjust start/end boundaries.
- Mark unsuitable candidate with a reason.
- Sort/filter by score, duration, category and discovery type.

### FR-011 — Clip boundary optimization [P0]
- Avoid cutting words.
- Prefer sentence boundaries.
- Preserve question/answer or narrative setup/payoff where relevant.
- Remove unnecessary silence only when safe.
- Respect user duration profile.
- Reject impossible or contextually incomplete candidates with explanation.
- Store original and optimized boundaries.

### FR-012 — Composition and reframing [P0 basic, P1 advanced]
- Produce vertical 9:16 output.
- Support original vertical content.
- Support centered crop and configurable focal point.
- P1 adds face/person tracking, active-speaker framing, split screen, screen-focused, picture-in-picture and object tracking.
- Generate timestamped composition keyframes.
- Smooth crop movement.
- Preserve important objects and text.
- Provide manual crop override.

### FR-013 — Caption generation [P0]
- Generate synchronized captions from transcript.
- Support Arabic and English.
- Support Arabic RTL, connected-letter shaping, mixed-direction punctuation and embedded English.
- Provide line wrapping, positioning, font selection and basic styles.
- Allow manual text and timing correction.
- Caption data must be independent from rendered video.

### FR-014 — Automated editing [P0]
- Generate a versioned Edit Decision List (EDL).
- Apply composition, captions, overlays and output profile.
- P1 adds brand kit, logo, music, transitions and advanced animations.
- User edits must create a new EDL version.
- Editing must be non-destructive.
- Manual and AI actions use the same typed command model.

### FR-015 — Rendering [P0]
- Render from a versioned EDL.
- Support browser rendering where reliable and server FFmpeg fallback.
- Report progress and resource usage.
- Support cancellation and bounded retries.
- Validate outputs before marking complete.
- Render execution must not run inside the HTTP request lifecycle.

### FR-016 — Quality assurance [P0]
- Validate file readability, streams, duration, aspect ratio, dimensions, audio presence and synchronization.
- Detect black/frozen frames and audio clipping where feasible.
- Validate caption safe areas and basic legibility.
- Report warnings separately from blocking failures.
- Retry fixable failures with bounded attempts.
- Require user intervention for non-automatable failures.

### FR-017 — Export [P0]
- Download individual clips.
- Download a ZIP package.
- Include thumbnail, captions and metadata when available.
- Use private object storage and short-lived signed download URLs.
- Enforce owner/organization access checks before issuing download URLs.
- Provide clear expiry and retry behavior.
- Include only validated clips in final package.

### FR-018 — Brand kits [P1]
- Upload logo and brand assets.
- Configure colors, fonts and caption style.
- Select a default kit per project.
- Validate uploaded file types and sizes.
- Keep assets private and scoped to the owner/organization.

### FR-019 — Usage and cost visibility [P1]
- Record AI provider/model, processing time, storage, render time and estimated cost.
- Display per-project usage.
- Enforce quotas only when a billing policy is defined.
- Avoid hard-coded “unlimited” usage assumptions.

### FR-020 — Direct publishing [P2]
- Out of scope for initial release.
- Future integrations must use official APIs and user-authorized scopes.
- Platform-specific constraints and permissions must be modeled independently from rendering.

## 8. Pipeline overview

```mermaid
flowchart TD
    A[YouTube URL] --> B[01 Source validation]
    B --> C[02 Authorized media acquisition]
    C --> D[03 Media preparation]
    D --> E[04 Content understanding]
    E --> F[05 Moment discovery]
    F --> G[06 Ranking and consolidation]
    G --> H[07 Boundary optimization]
    H --> I[08 Composition planning]
    I --> J[09 Caption generation]
    J --> K[10 EDL and automated editing]
    K --> L[11 Rendering]
    L --> M[12 Quality assurance]
    M -->|Pass| N[13 Export and packaging]
    M -->|Fixable| K
    M -->|Needs user| R[Assisted review]
    R --> K
```

## 9. Pipeline stage requirements

The detailed contracts are in `PIPELINE-SPECIFICATION.md`. At a product level:
1. Source validation & ingestion.
2. Media acquisition.
3. Media preparation.
4. Content understanding.
5. Moment discovery.
6. Evaluation and ranking.
7. Clip boundary optimization.
8. Composition/reframing.
9. Caption and typography generation.
10. Automated editing and EDL.
11. Rendering.
12. Quality assurance.
13. Export and packaging.

Every stage must be independently executable, independently testable, recoverable and replaceable.

## 10. User-configurable production settings

### Initial project settings
- Automation mode: Automatic / Assisted.
- Language: Auto-detect / Arabic / English.
- Number of clips: proposed default 5; configurable.
- Duration profile: 15–30, 30–45, 45–60, 60–90 seconds, Flexible.
- Content objective: General, Educational, Entertainment, Storytelling, Engagement, Promotional.
- Output profile: Vertical 9:16 / source-compatible (P0 vertical default).
- Editing style: Auto-selected / user-selected.
- Minimum candidate quality: configurable threshold.
- Include heatmap signal when available: enabled by default.
- Rights confirmation: required.

### Proposed defaults requiring validation
- Maximum source duration: 3 hours initially.
- Default clip count: 5.
- Default target duration: 30–60 seconds.
- Output: MP4, H.264, AAC, 1080×1920.
- Language: auto-detect.
- Human review: optional.
- Retry: stage-specific bounded retry.
- Original source retention: configurable policy.

## 11. Supported content genres

The pipeline must not fork into separate products for each genre. Use one general pipeline with optional genre-specific analysis strategies.

| Genre | Additional signals |
|---|---|
| Podcast | Dialogue flow, speaker turns, stories |
| Interview | Question/answer completeness |
| Educational | Concepts, explanations, examples |
| Tutorial | Screen actions, demonstrations, on-screen text |
| Gaming | Gameplay events, reactions, commentary |
| Documentary | Narrative arcs, scenes, evidence |
| Commentary | Arguments, claims, opinions |
| Vlog | Activities, stories, reactions |
| News | Reports, claims, statements and context |

Genre classification is probabilistic and multi-label.

## 12. Non-functional requirements

### Reliability
- Stage execution persisted in database.
- Idempotency keys for externally triggered operations.
- Retry with exponential backoff and jitter for transient errors.
- Dead-letter handling for exhausted retries.
- Resume from last valid artifact.
- Cancellation is cooperative and cleans temporary resources.
- Duplicate queue delivery must not duplicate final artifacts.

### Performance
Initial targets are **proposed**, to be validated on a defined hardware baseline:
- Project creation API p95 under 500 ms excluding external provider calls.
- Progress updates visible within 5 seconds of stage changes.
- UI remains responsive during processing.
- A 60-minute source should be processed asynchronously; no fixed end-to-end SLA until benchmark data exists.
- Render throughput and concurrency must be measured per worker hardware.

**Status (C7):** first baseline measured — project creation p95 **111.7 ms**
(dev hardware, target met); per-target status, method and the staging
re-run procedure are in `docs/BENCHMARKS.md`.

### Scalability
- Stateless API instances where possible.
- Separate queue worker pools by workload type.
- Concurrency limits per provider and worker class.
- Backpressure when storage, CPU, GPU or provider quotas are constrained.
- Horizontal scaling through queue consumers.

### Security
- Better Auth sessions.
- Server-side authorization on every resource operation.
- Private object storage.
- Short-lived signed downloads.
- Rate limits and abuse controls.
- Secrets only in secret manager/environment, never source control.
- Input validation and safe media processing.
- No arbitrary FFmpeg filter injection.
- File type and size validation.
- Audit log for sensitive operations.

### Accessibility and usability
- Keyboard-accessible core workflows.
- Visible focus states.
- Contrast-aware text.
- Clear error recovery.
- Loading, empty, partial and failure states.
- Responsive desktop/tablet/mobile layouts.
- RTL-aware Arabic interface if Arabic UI localization is introduced; Arabic video captions are mandatory even if UI localization is later.

## 13. Core success metrics

Do not use “viral views” as a guaranteed product metric. Measure product quality and workflow efficiency.

- Percentage of projects reaching completed export.
- Median time from source submission to first preview.
- Percentage of clips passing QA without manual repair.
- Human acceptance rate of top-ranked candidates.
- Percentage of clips with manually adjusted boundaries.
- Caption correction rate by language.
- Render failure rate.
- Stage retry rate.
- Cost per source minute and per exported clip.
- User time saved compared with manual editing.
- Repeat project creation and retention.
- Export/download success rate.

## 14. Acceptance criteria for initial release

A release is not complete until:
1. User can authenticate and create a project.
2. User can submit a valid authorized YouTube source.
3. Source metadata and rights confirmation are stored.
4. Authorized media acquisition succeeds or fails with an actionable error.
5. Media preparation generates traceable assets.
6. ContentMap includes timestamped transcript and available visual/audio analysis.
7. Discovery works without heatmap data.
8. Candidate ranking explains scores.
9. User can select and adjust candidates in Assisted mode.
10. Automatic mode can progress without candidate-by-candidate user interaction.
11. Composition and captions produce a valid vertical video.
12. EDL is versioned and reproducible.
13. Rendered output passes QA or is explicitly flagged for review.
14. Individual and ZIP downloads are secure.
15. Pipeline can recover from a failed worker without repeating successful stages.
16. Tenant/resource access tests prevent cross-user and cross-organization access.
17. Arabic and English caption rendering tests pass.
18. Documentation, telemetry and operational runbooks are delivered
    (C5: `docs/RUNBOOK.md`, token-gated `/api/metrics` Prometheus endpoint,
    and a backup→restore→verify drill proven locally and in CI).
19. Organization membership is enforced server-side: cross-tenant access
    returns 404, the role matrix is applied to invitations, role changes,
    member removal and organization deletion, the last owner is protected,
    and deleting an organization transfers its projects instead of deleting
    them (FR-002).
20. Per-project usage (transcription runs/minutes, render outcomes and time,
    storage bytes, export packages) and a versioned cost *estimate* are
    readable by project members (FR-019), and sensitive operations are
    recorded in an append-only audit trail that owners/admins can read and
    that never contains invitation tokens.
21. Worker pools can be split by workload class at process level
    (`WORKER_CLASSES`): every queue and worker maps to exactly one class,
    render work can run in a dedicated process that never shares an event
    loop with lightweight jobs, an API-only process is possible, and an
    unknown class name fails startup instead of silently disabling workers
    (ARCHITECTURE §4, PRD §12 scalability).
22. A native clip editor (no third-party frame) loads a clip's head edit
    revision, previews typed commands locally and saves them as versioned
    revisions, seeds Arabic/English captions from the transcript with per-cue
    direction, and enforces organization membership on the v1 edit surface:
    404 for non-members, 403 for members without the edit capability
    (FR-010, FR-013, FR-014).
23. Source and upload caps are enforced server-side (PRD §16): sources over
    3 hours are rejected with an actionable error at validation and again
    before acquisition, no upload path can accept more than the 2 GiB
    platform ceiling (pre-body Content-Length check plus a multer `fileSize`
    limit on every multipart endpoint), and duration parsing handles both
    provider shapes (ISO 8601 and seconds) so the cap cannot be bypassed by
    a different metadata format.
24. Retention is enforced, not just documented (PRD §16): deleting a project
    snapshots every object key it owned into a `RetentionRecord` inside the
    same FK-safe transaction (a processed project with edit revisions and
    renders now deletes cleanly — the `Restrict` child order is covered by
    unit and e2e tests), a daily queue sweep purges source media/proxies at
    `RETENTION_SOURCE_DAYS` (default 30) and renders/packages at
    `RETENTION_RENDER_DAYS` (default 90), the sweep is idempotent per bucket
    and fail-soft per record, audit events age out at `RETENTION_AUDIT_DAYS`
    (default 365), and an invalid retention window fails startup.

## 15. Risks and mitigations

| Risk | Mitigation |
|---|---|
| YouTube acquisition restrictions | Authorized provider abstraction, rights confirmation, upload fallback |
| Heatmap unavailable | Multi-signal discovery |
| ASR errors | Provider abstraction, confidence thresholds, user correction |
| Arabic RTL rendering defects | Dedicated shaping and mixed-direction test corpus |
| False speaker tracking | Confidence thresholds and manual override |
| Contextless clips | Narrative completeness and boundary optimization |
| Expensive analysis | Sampling, caching, model routing, usage tracking |
| Render resource exhaustion | Worker isolation, quotas, concurrency limits |
| Duplicate jobs | Idempotency and artifact uniqueness |
| AI hallucination | Timestamped evidence and schema validation |
| Model/provider drift | Store model versions and benchmark fixtures |
| Figma-to-code mismatch | Design tokens, component contracts and visual regression tests |

## 16. Decision record (formerly open decisions)

**Resolved in Tier C (C1), 2026-12-16** — values locked with the product owner:

| Decision | Resolution | Delivered by |
|---|---|---|
| Email delivery provider | **Resend API** behind an `EmailProvider` port (ARCHITECTURE §9); log-only transport in dev/tests | C2 |
| Retention/deletion policy | Source media + proxies: purged **30 days** after project deletion; rendered clips: **90 days**; audit events: **1 year** (append-only, never purged early). All windows env-configurable (`RETENTION_*_DAYS`) | C3 |
| AI/ASR/vision providers + budgets | **OpenAI-compatible transcription adapter** (OpenAI / Deepgram / Groq selected by base URL + key, no code change) and **Mimo LLM** for language tasks; monthly spend capped by `MAX_MONTHLY_COST_USD` enforced fail-closed against B6 usage accounting (**enforced — C3c**: 402 `BUDGET_EXCEEDED` at every spend-initiating enqueue point) | C3 (cap: C3c) |
| Maximum source size/duration | **3 hours** max source duration, **2 GiB** max upload, enforced server-side on every acquisition and upload path with actionable errors | C3 |

**Resolved by implementation** (verified against code, `docs/audit/REPOSITORY-AUDIT.md`):

- *YouTube integration and media acquisition:* official YouTube Data API v3 for public metadata, YouTube Analytics API for creator-authorized retention reports, and explicit rights confirmation plus original-media upload for processing. YouTube APIs do not provide downloadable video streams. Legal/policy sign-off remains a launch-checklist item for the C7 go/no-go — tracked in `docs/GO-LIVE-CHECKLIST.md` §5.
- *Direct upload:* **P0** — upload endpoints already ship
  (`studio.controller`, `clip.service`) with `UPLOAD_MAX_SIZE_BYTES`.
- *Google OAuth:* optional — enabled automatically when credentials are
  configured; not a launch blocker.
- *Organizations:* **P0** — shipped in B5 with the full role matrix.
- *Browser vs server rendering:* **server FFmpeg is the primary path for every
  render operation**; browser WebCodecs/WebGPU is deferred to P2 (the README
  claim is doc drift — audit §9/S-7).

**Still open — explicitly not blocking initial production:**

- UI language localization scope beyond Arabic/English video captions
  (captions remain mandatory in both languages either way).
- Brand kit and advanced composition priorities (FR-018 stays P1).
- Whether generated titles/hashtags are included in the export package (P2).
