# Pipeline Specification — 13 Stages

## 1. Contract conventions

Each stage:
- Accepts versioned, validated input.
- Produces immutable/versioned artifacts.
- Records execution metadata and provenance.
- Is idempotent for the same input artifact version and configuration.
- Emits progress events.
- Classifies errors as transient, permanent, policy-blocked, or user-action-required.
- Can be retried independently.
- Does not mutate upstream artifacts.

A stage is a logical domain operation. A job is an execution unit. A worker executes jobs. A pipeline run coordinates stage dependencies.

## 2. Pipeline execution graph

```mermaid
flowchart TD
  A[Source] --> B[Validation]
  B --> C[Acquisition]
  C --> D[Preparation]
  D --> E1[Audio analysis]
  D --> E2[Visual analysis]
  E1 --> E3[Semantic analysis]
  E2 --> E3
  E3 --> F[Discovery]
  F --> G[Ranking and dedupe]
  G --> H[Boundary optimization]
  H --> I[Composition planning]
  H --> J[Caption generation]
  I --> K[EDL assembly]
  J --> K
  K --> L[Render]
  L --> M[QA]
  M -->|Pass| N[Export]
  M -->|Repair| K
  M -->|Manual| O[Review]
  O --> K
```

Audio and visual analysis may run in parallel. Stage dependency is artifact-driven, not tied to a single sequential worker.

## 3. Stage 01 — Source validation and ingestion

### Responsibilities
- Parse supported YouTube URL variants.
- Canonicalize platform video ID.
- Retrieve accessible metadata.
- Check source availability and restrictions.
- Record rights assertion.
- Create SourceVideo, Project and PipelineRun.
- Snapshot project settings.

### Input
`CreateProjectCommand`: source URL, project name, mode, production settings, rights assertion.

### Output
`SourceVideo`, `ProcessingProject`, `PipelineRun`, metadata snapshot.

### Validation
- URL host must be allowlisted.
- ID must match platform identifier rules.
- No arbitrary URL fetching.
- SSRF protection for any provider callback or metadata resolver.
- Rights assertion required before acquisition.

### Implementation note (current)
Rights assertions are persisted on `ProjectSource` (`rightsConfirmed`,
`rightsConfirmedAt`, `rightsConfirmedBy`) through
`POST /api/projects/:projectId/sources/:sourceId/confirm-rights`. The body
must be an explicit boolean (`{ "confirmed": true }`); cross-tenant
confirmation returns 404 and unauthenticated requests return 401.
Media acquisition endpoints (`POST /api/projects/:projectId/clips/editor-source`)
refuse to download an unconfirmed source with 403.

### Failure classes
Invalid URL (permanent), unavailable source (permanent until source changes), metadata provider timeout (transient), rights not confirmed (policy blocked).

## 4. Stage 02 — Authorized media acquisition

### Responsibilities
- Resolve the media source selected by the user and its approved acquisition path.
- Accept an authorized original-media upload or another explicitly approved provider that is contractually and technically permitted to supply the media bytes.
- Verify file integrity/checksum and inspect the actual media object.
- Store the private original asset and record provenance, uploader, rights assertion, source reference, and acquisition method.
- Link the verified media asset to the source/project before any downstream processing is queued.

### YouTube API boundary
YouTube Data API provides supported metadata and YouTube Analytics API provides eligible, authorized creator analytics. Neither API provides a general-purpose endpoint for downloading a video's media stream. A YouTube watch URL, video ID, metadata response, thumbnail, or analytics report is not a media file and must never be treated as one. The core product must not depend on yt-dlp or bypass YouTube access controls, DRM, or platform restrictions.

When a user pastes a YouTube URL, Stage 01 may retrieve permitted metadata and create the source/project record. Stage 02 remains pending until the user supplies an authorized original media file or a separately approved acquisition integration completes. UI and API states must clearly communicate this distinction.

### Quality profiles
Quality profiles apply only after an authorized media object has been obtained:
- Analysis: cost/latency optimized derivative generation.
- Standard: normal production.
- High quality: maximum supported source fidelity.

### Output
`AcquiredMedia` with verified storage key, stream metadata, duration, byte size, checksum, uploader/rights context, and acquisition provenance.

### Invariants
- Never infer download permission or rights from public visibility, URL possession, or channel connection.
- Never claim that official YouTube APIs supplied downloadable media bytes.
- Never bypass DRM, access controls, or platform restrictions.
- Never enqueue media processing for metadata-only, unverified, inaccessible, or unauthorized sources.
- Preserve the original authorized asset and make storage private.
- Use allowlisted providers and constrained network egress for any approved external acquisition integration.

## 5. Stage 03 — Media preparation

### Responsibilities
- FFprobe inspection.
- Audio extraction.
- Proxy generation.
- Poster and timeline thumbnail generation.
- Contact sheet generation.
- Scene/shot boundary preprocessing.
- Timestamp mapping and stream synchronization.

### Output
`PreparedMediaPackage` with source, audio, proxy, thumbnails, technical metadata and timebase mapping.

### Acceptance
- Derivatives map back to source timeline.
- A/V sync remains within configured tolerance.
- Unsupported streams are reported, not silently dropped.
- Preparation is resumable.

### Implementation note (current, S-D D3)

`executePreparation` materializes the source once (hash + ffprobe, `kind:
"source"`), then persists each FR-006 derivative as its own `MediaAsset` row
under `sources/{projectId}/{sourceId}/prep/`:

| kind | object | notes |
|---|---|---|
| `audio` | `audio.wav` | 16 kHz mono PCM (skipped when the source has no audio) |
| `proxy` | `proxy.mp4` | 360p H.264/AAC, faststart, 30 min bounded timeout |
| `poster` | `poster.jpg` | frame at 1 s (mid-clip for < 2 s sources) |
| `thumbnail` | `thumb-00.jpg` … `thumb-09.jpg` | 10 evenly spaced frames, each its own row |
| `shot-boundaries` | `shots.json` | ffmpeg `select=gt(scene,0.3)` at 320 px, ≤ 1000 `pts_time` values; `{threshold, boundariesSec}` also kept in `probeJson` |

Idempotency is **per derivative**: a partially completed preparation resumes
without redoing the source hash or the derivatives already stored, and a fully
prepared source returns without materializing anything. Retention treats every
non-`render` kind as source media (purged with the source window).

## 6. Stage 04 — Content understanding

### Audio track
- ASR transcript.
- Word/sentence timestamps.
- Language and code-switch detection.
- Speaker diarization.
- Voice activity and silence intervals.
- Optional emotion/delivery signals.
- Music and sound-event labels.

### Visual track
- Scene/shot segmentation.
- Face/person/object detection.
- Tracking.
- Screen and text detection.
- OCR.
- Visual activity and composition features.
- Speaker-to-face association when confidence supports it.

### Semantic track
- Topic and chapter extraction.
- Key points.
- Explanations, anecdotes, claims, questions and answers.
- Story setup/development/payoff.
- Humor, surprise and emotional moments.
- Genre classification as multi-label probability.

### Arabic/English requirements
- Egyptian Arabic and Modern Standard Arabic must be represented.
- English and mixed Arabic-English utterances are valid.
- Language may change within a sentence.
- Keep original transcript and any normalized transcript separate.
- Do not silently translate source speech.
- Store text direction and language metadata for captioning.

### Output
`ContentMap` referencing all evidence with source time ranges.

### Implementation note (current)
Stage 04 audio-track transcription is implemented; visual and semantic tracks
are pending:

- `POST /api/projects/:projectId/sources/:sourceId/transcribe` enqueues a
  `content-understanding` queue job (`transcribe-source`) and returns 202 —
  transcription never runs inside the HTTP request.
- The worker (`content-understanding.worker.ts`) is idempotent: an existing
  `ContentMap` for the source short-circuits, and the
  `@@unique([projectSourceId, version])` constraint absorbs concurrent
  at-least-once deliveries (P2002 = already done).
- Media is read only from private storage after explicit rights confirmation
  and original-media upload. Missing media fails closed; no watch-URL downloader
  or synthetic storage key is used. Temporary files are always cleaned up.
- `GET .../content-map` returns the latest version to the project owner only
  (404 for cross-tenant and unknown resources).
- Provider: OpenAI-compatible `/audio/transcriptions` adapter
  (`ASR_API_URL`/`ASR_MODEL`/`ASR_API_KEY`/`ASR_TIMEOUT_MS`) with
  `response_format=verbose_json` and `word_timestamps=true`. Provider output is
  runtime-validated against `TranscriptionResultSchema` (shared) and stored on
  the `ContentMap` row with provider/model provenance.
- Audio extraction: fixed FFmpeg argv (`-vn -ac 1 -ar 16000 -c:a pcm_s16le`),
  never built from untrusted strings.
- Diarization, VAD/silence intervals, visual track and semantic track remain
  unimplemented (see §6 lists above).

## 7. Stage 05 — Moment discovery

Independent strategies:
1. Creator-authorized YouTube Analytics audience-retention signal, when available. This is not a public replay-heatmap API or a direct copy of the YouTube Studio graph.
2. Semantic statement discovery.
3. Narrative arc discovery.
4. Audio event/delivery discovery.
5. Visual event/demo/reaction discovery.

Each strategy emits `CandidateMoment` with:
- start/end.
- discovery method.
- category.
- title and description.
- confidence.
- transcript segment references.
- visual/audio/retention evidence.
- strategy version.

Overlapping candidates are retained until consolidation.

### Implementation note (current, B3)

`discoverSemanticMoments` (`packages/shared/src/algorithm/semantic-discovery.ts`)
derives candidates from the Stage 04 transcript using bilingual (Arabic +
English) narrative heuristics, so discovery is **never heatmap-only** (FR-008):

- window search extends a start segment while the window stays within
  `[15 s, 60 s]` and at most 6 segments, deduplicated by window identity;
- five calibrated signals are emitted per candidate — `hook`, `narrative`,
  `standalone`, `engagement`, `contextDependency` — each with human-readable,
  timestamped reasons (PRD principle 3: evidence-backed AI);
- every reason becomes a `CandidateEvidence` row carrying the source time
  range, so any claim is traceable to the transcript;
- Arabic and Latin marker sets are matched with Unicode word-boundary
  expressions (`startsWithWord`/`containsWord`) because JS `\b` does not treat
  Arabic letters as word characters.

Strategy coverage today:

| Strategy | Status |
|---|---|
| Creator-authorized Analytics retention | implemented in project scene discovery via YouTube Analytics and the shared scoring algorithm (PR #47 merged) |
| Duration fallback | implemented — `generateFallbackScenes` |
| Semantic (transcript) | implemented — `discoverSemanticMoments` |
| Narrative arc | partially (narrative signal inside the semantic window) |
| Audio/visual event | not implemented |

`SceneGenerationService` runs all available strategies for a source and
persists them as `ProjectScene` rows tagged `analysisJson.discovery`
(`heatmap` | `fallback` | `semantic`); semantic candidates that overlap an
already-persisted retention candidate by ≥ 60 % of the shorter window are
consolidated away instead of duplicated. Read-only discovery for the UI is
`GET /projects/:projectId/sources/:sourceId/moments[?objective=…]`.

## 8. Stage 06 — Ranking and consolidation

### Initial weighted model (proposed)
| Criterion | Initial weight |
|---|---:|
| Hook strength | 20% |
| Standalone value | 20% |
| Narrative completeness | 15% |
| Information value | 15% |
| Emotional engagement | 10% |
| Visual engagement | 10% |
| Audio engagement | 5% |
| Context independence | 5% |

Weights are hypotheses; validate using a human-labelled benchmark set. Context dependency should reduce score. Use separate calibrated score dimensions rather than treating all signals as interchangeable.

### Consolidation
- Merge candidates that describe the same contiguous idea.
- Preserve all discovery evidence.
- Penalize near-duplicate candidates.
- Avoid selecting many clips from the same repetitive segment.
- Enforce clip-count preference as a target, not a reason to include low-quality clips.

### Output
`RankedMoment` with normalized scores, explanation, ranking version and evidence.

### Implementation note (current, S-D D2)

`rankMoments` implements FR-009 over **all eight** transcript-measurable
factors (`OBJECTIVE_PROFILES`, `weightsVersion: "2"`). The three dimensions
added by S-D D2 — `informationValue`, `emotionalEngagement`,
`visualAudioEngagement` — are scored from transcript cues (causal/
informational markers and figures; emotional vocabulary and first-person
accounts; audio/visual directives such as "watch"/"listen"). Stage 04
vision/audio analysis can refine `visualAudioEngagement` later without a
ranking-format change. Redundancy is handled by consolidation (below), not
by a score dimension.

| Factor | general | educational | entertainment | storytelling | engagement | promotional |
|---|---:|---:|---:|---:|---:|---:|
| hook | .25 | .12 | .30 | .17 | .26 | .26 |
| narrative | .20 | .24 | .13 | .34 | .17 | .21 |
| standalone | .17 | .24 | .13 | .17 | .09 | .17 |
| engagement | .13 | .08 | .26 | .09 | .30 | .13 |
| contextDependency (penalty) | .08 | .12 | .04 | .08 | .04 | .08 |
| informationValue | .07 | .15 | .04 | .05 | .04 | .06 |
| emotionalEngagement | .05 | .03 | .07 | .07 | .07 | .06 |
| visualAudioEngagement | .05 | .02 | .03 | .03 | .03 | .03 |

- `contextDependency` contributes `(1 − score)`: a window that opens on a
  connective or a dangling pronoun is **penalised**, never rewarded.
- Weights are selected by content objective at request time and normalised, so
  only relative magnitudes matter; `weightsVersion` is stamped on every result
  so historical rankings stay reproducible (FR-009).
- Scores are relative fit, **not** virality predictions (PRD non-goal).
- Explanations only cite factors that add value — quoting the penalty factor
  would read backwards to a reviewer.
- Consolidation (`consolidateCandidates`) merges windows overlapping ≥ 60 % of
  the shorter one: the stronger window survives, it expands to cover both, and
  evidence from every contributing strategy is preserved and de-duplicated.

## 9. Stage 07 — Boundary optimization

- Expand to complete words and sentences.
- Include relevant question/context.
- Include narrative setup and payoff.
- Trim silence only when it does not damage meaning.
- Respect configured duration profile.
- Avoid unnatural starts/ends.
- Keep original discovered bounds and optimized bounds.
- Reject candidate if coherence cannot be achieved within allowed duration.

Output `ApprovedClipSegment`.

## 10. Stage 08 — Composition and reframing

P0:
- 9:16 output.
- Original vertical handling.
- Center/focal crop.
- Safe-area awareness.
- Manual crop override.

P1:
- Face/person tracking.
- Active speaker framing.
- Split-screen.
- Screen-focused tutorial composition.
- Picture-in-picture.
- Object tracking.
- Multi-person layout.

Output timestamped `CompositionPlan` keyframes. Smooth motion and avoid crop jitter. When tracking confidence is low, fall back to stable crop and mark a warning.

## 11. Stage 09 — Caption generation

- Build captions from timestamped transcript.
- Keep transcript data separate from caption presentation.
- Word/sentence synchronization.
- Punctuation and line breaks.
- Arabic shaping and bidi.
- RTL and mixed-direction text.
- Safe-area placement.
- Style templates.
- Manual correction.
- SRT/VTT export.

Output `CaptionTrack` with segments, text, timing, language, direction and style.

### Implementation note (current, B2)

- `generateCuesFromTranscript` (`packages/shared/src/content/captions.ts`)
  builds a `CaptionTrack` from the Stage 04 transcript: deterministic cue ids
  (`cue-0000`, …), word-aware chunking at `maxCharsPerCue` (default 30), cue
  direction from the segment `direction`/BCP-47 language, and sorted,
  non-overlapping timing normalised even for unsorted transcript input — the
  output satisfies edit-document invariants I-11…I-15 by construction.
- Caption edits reuse the existing typed commands (`AddCaptionCue`,
  `UpdateCaptionText`, `UpdateCaptionTiming`, `SetCueDirection`,
  `SetCaptionStyle`), so captions remain non-destructive and versioned.
- Arabic is rendered through libass with the bundled Noto Sans Arabic; ffmpeg's
  `drawtext` cannot shape and reorder Arabic at the same time (probe evidence
  and routing in `docs/VIDEO-ENGINE.md` §4).
- Implemented (B7): `POST /api/v1/clips/:clipId/captions/seed` seeds a clip's
  document from its `ContentMap`. `append` (default) skips cues whose
  deterministic id already exists **or** that would overlap an existing cue
  (invariant I-12 — a manual cue wins over a generated one); `replace` rebuilds
  the whole cue set. Source-absolute transcript times are projected into the
  clip's segment window first, so cue times satisfy I-11 (`[0, duration]`), and
  long transcripts are written in batches of ≤ 100 commands.
- Not yet implemented: SRT/VTT export endpoints.

## 12. Stage 10 — EDL assembly and automated editing

The EDL is the canonical non-destructive editing representation. It includes:
- Source range.
- Output profile.
- Composition track.
- Caption track.
- Overlay tracks.
- Audio track and normalization.
- Transitions and effects.
- Asset references.
- Version and provenance.

AI and user edits must become typed, validated, undoable operations. Do not allow free-form model-generated filter strings to execute directly.

## 13. Stage 11 — Rendering

- Browser WebCodecs/WebGPU for compatible preview/export workflows where stable.
- Server FFmpeg for heavy processing, unsupported browser features, fallback and deterministic server jobs.
- Render from immutable EDL version.
- Record renderer version and settings.
- Progress, cancellation, bounded retries.
- Temporary asset cleanup.
- Output checksum.

P0 output proposal: MP4, H.264, AAC, 1080×1920, 9:16. Preserve source-compatible frame rate where practical; normalize only when necessary.

## 14. Stage 12 — Quality assurance

Technical checks:
- File exists and decodes.
- Duration and dimensions.
- Expected streams.
- A/V synchronization.
- Black/frozen frame detection.
- Audio clipping and loudness checks.

Visual checks:
- Crop stability.
- Main subject/object visibility.
- Caption safe area and legibility.
- No unintended blank regions or overlay collisions.

Content checks:
- Clip begins/ends naturally.
- Captions align with speech.
- Meaning/context preserved.
- No major transcription omissions.

Status: passed, warning, failed, review-required. Warnings are not automatically fatal.

**Implemented (S-D D1):** the M1 gate (`qa.ts`, 13 checks) plus the M5
completion (`qa-m5.ts`) cover technical checks with `blackdetect`/
`freezedetect` (black/frozen), `volumedetect`/`loudnorm` (clipping,
loudness), stream `start_time` delta (A/V sync), pixel-level caption-band
non-blank, OCR legibility (conditional on `OCR_PATH`) and soft-subtitle
presence — 21 closed check IDs, thresholds and marks in
`qa-warnings.md` (D-QA-W1/D-QA-W2). Visual crop/subject checks and
content-level checks remain assisted-review items.

## 15. Stage 13 — Export and packaging

- Individual MP4 downloads.
- ZIP package.
- Thumbnail.
- SRT/VTT.
- Metadata JSON.
- Project report.
- Signed, expiring download access.
- Only validated outputs included by default.

### Implementation note (current, B4)

- **Archive writer** — `packages/shared/src/export/zip.ts` is a dependency-free
  PKWARE ZIP writer (STORED, no ZIP64): MP4 payload is already entropy-coded,
  so compression would only cost CPU, and keeping the writer in-repo makes
  package bytes deterministic for a given input. Entry names are validated
  against zip-slip (`..`, `.`, absolute paths, backslashes, NUL) because the
  archive is extracted by users downstream. Hard limits are enforced, not
  approximated: ≤ 65535 entries and ≤ 4 GiB; the packaging worker additionally
  refuses archives above **2 GiB** so a worker cannot exhaust its own heap.
- **Manifest** — every ZIP carries `metadata.json` validated on write by
  `ExportManifestSchema` (`formatVersion: 1`): project/source provenance, the
  included clips (path, bytes, duration, QA outcome, QA checks passed), every
  exclusion with a human-readable reason, and total bytes. Nothing is silently
  dropped — a render that cannot be packaged is listed under `excluded`.
- **Eligibility is one rule, shared** — `partitionRenderCandidates` decides
  what may enter an archive (`completed`/`completed_with_warnings` + QA
  `pass`/`pass_with_warnings` + a stored artifact) and is used by both the API
  and the worker, so the set the API reports and the set the worker packages
  cannot diverge. Only validated clips are packaged (FR-017).
- **Asynchronous packaging** — `POST /api/projects/:projectId/exports` checks
  ownership, rejects a project with no validated render (400), persists an
  `ExportPackage` row and enqueues `export-package` (QueueName
  `EXPORT_PACKAGE`); it returns `201` and never builds an archive inline. An
  in-flight package is returned instead of stacking duplicates.
- **Worker** — `buildExportPackage` claims the row with a conditional
  `updateMany` (`queued`/`failed`, or `running` older than 15 min) so duplicate
  queue delivery cannot build twice, is a no-op when the row is already
  `ready`, reads each artifact, writes
  `exports/<projectId>/<exportId>.zip` and records
  `status: ready | failed` with `includedCount`/`excludedCount`/`manifestJson`.
  Transient failures are rethrown for BullMQ's bounded retries; permanent ones
  are recorded immediately. Stored `errorMessage` is ours and sanitized —
  never a storage key, path or stack trace.
- **Signed downloads** — `POST .../exports/:exportId/download` issues an
  HMAC-SHA256 URL over `export:<exportId>:expires` (domain-separated from the
  legacy clip and v1 render signatures, so one can never be replayed as the
  other) with a TTL clamped to 30–300 s. `GET .../file` is the only
  unauthenticated route: the signature is verified *before* any storage
  lookup, the path project must own the export, and the response is
  `no-store` with an RFC 5987 `Content-Disposition`.
- **Not yet packaged** — SRT/VTT captions, thumbnails and the project report;
  individual MP4 downloads already exist on the legacy clip routes.

## 16. Job lifecycle and recovery

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running
  running --> succeeded
  running --> retry_wait: transient error
  retry_wait --> queued
  running --> failed: permanent/exhausted
  running --> needs_user_action
  needs_user_action --> queued: user resolves
  queued --> cancelled
  running --> cancelling
  cancelling --> cancelled
```

- A pipeline run aggregates stage executions.
- A stage execution may create one or more jobs.
- Jobs are at-least-once; handlers must be idempotent.
- Persist state transitions before emitting events.
- Use transactional outbox or equivalent reliable event publication where needed.
- Retry only transient errors.
- Do not retry policy-blocked or invalid input errors.
- Cancellation must stop child jobs cooperatively and release temporary resources.

### 16.1 Implemented orchestrator (S-B)

The v1 orchestrator (`apps/api/src/application/services/pipeline-orchestrator.ts`
+ `infrastructure/workers/pipeline.worker.ts`) implements the lifecycle above:

- **Auto-chain:** `AUTO_STAGES` = 02 acquisition → 03 preparation →
  04 content-understanding → 05/06 scene-generation → 07 boundary-optimization.
  Stages 08–13 (composition, captions, EDL, render, QA, export) remain manual
  or user-triggered. Each `PipelineRun` freezes a validated `ProjectSettings`
  snapshot (`Project.settingsJson`) at creation.
- **Queue:** one `pipeline` queue (BullMQ, `network` workload class), job name
  `stage`, strict payload `{ schemaVersion: 1, runId, stage }`, and deterministic
  `jobId = ${runId}-${stage}` so a redelivered start/advance cannot stack a second job for the same stage.
  Unknown fields, malformed UUIDs, unsupported versions and stages outside the
  auto chain are rejected before database access.
- **API:** `POST/GET /projects/:projectId/pipeline-runs` and
  `POST .../:runId/cancel` — start is idempotent per `idempotencyKey`
  (unique `[projectId, idempotencyKey]`, P2002 race → winner re-read),
  authorization is `editProjects` for mutations / view for reads, the C3c
  budget gate runs before persist, and a rights assertion is required (403).
- **Stage entry guard:** `[runId, stage]` is unique; a `completed`/`cancelled`
  stage short-circuits, so at-least-once delivery and recovery never re-apply
  side effects (AC-15). Stage outputs are persisted as scalar JSON on
  `StageExecution.artifactJson` (provenance: counts, provider/model/version).
- **Retry:** ≤3 attempts per stage with full-jitter exponential backoff
  (2 s base, 30 s cap). `PermanentStageError` (rights, missing source,
  unusable media) maps to BullMQ `UnrecoverableError` immediately; the final
  failed attempt terminal-fails stage + run with a sanitized message
  (paths and credential-shaped fragments stripped, 200-char cap).
- **Cancel:** cooperative — the run and every non-terminal stage flip to
  `cancelled` under status-guarded `updateMany`; a stage already executing
  finishes but its `advanceRun` sees the terminal state and stops the chain.
- **Recovery:** on worker startup `recoverInflightRuns` re-enqueues runs that
  are `pending`/`running`, resetting a crashed `running` stage to `pending`
  first; runs with all stages finished but no final state are closed out as
  `completed`. Recovery is idempotent (deterministic jobIds).
- **Progress UI (S-C):** the project detail screen (`PipelineRunPanel`) reads
  the run API with **2 s polling while the newest run is `pending`/`running`**
  and stops on terminal status (ARCHITECTURE §8 polling fallback; a run-level
  SSE stream is deferred). Progress therefore surfaces within the PRD §12
  five-second budget without a push channel.

## 17. Pipeline events

Suggested domain events:
- `project.created`
- `source.validated`
- `media.acquisition.started`
- `media.acquisition.completed`
- `media.preparation.completed`
- `content.analysis.completed`
- `moments.discovered`
- `moments.ranked`
- `clips.optimized`
- `composition.planned`
- `captions.generated`
- `edl.created`
- `render.started`
- `render.completed`
- `quality.completed`
- `export.ready`
- `pipeline.failed`
- `pipeline.cancelled`

Events must include project/run/stage IDs, timestamp, correlation ID and schema version. Avoid embedding secrets or large payloads.
