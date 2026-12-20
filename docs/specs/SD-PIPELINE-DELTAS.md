# S-D — Pipeline capability deltas deferred from S-B

**Status:** 🚧 In progress (QA M5 first, then ranking persistence, media-prep
derivatives, composition keyframes)
**Depends on:** S-B (`docs/specs/SB-PIPELINE-ORCHESTRATOR.md`) — these four
items are its recorded non-goals.

## D1 — QA M5 checks (FR-016 completion, `EDIT-DOCUMENT.md` §12)

**Status:** ✅ Implemented + verified (api 58 suites / 542 tests; gate suite
15/15 incl. real-render M5 assertions; `pnpm lint` green)

Implements the eight check IDs the M1 gate explicitly deferred
(`render-qa-gate.spec.ts` `DEFERRED_M5_IDS`, `EDIT-DOCUMENT.md` §12.2,
qa.ts header "Deferred to M5"):

| Check ID | Measurement | Severity |
|---|---|---|
| `BLACK_FRAME` | `blackdetect=d=0.1:pix_th=0.10`; total black excluding ±0.25 s edges | >20 % of duration ⇒ **fail**; any ⇒ warn |
| `FROZEN_FRAME` | `freezedetect=n=-60dB:d=0.5` | >20 % of duration ⇒ **fail**; any ⇒ warn |
| `AUDIO_CLIP` | `volumedetect` peak `max_volume ≥ -0.1 dB` | warn (non-blocking) |
| `LOUDNESS` | `loudnorm=print_format=json` `input_i`; silent (`max_volume ≤ -60 dB`) ⇒ pass | outside [-24, -9] LUFS ⇒ warn |
| `AV_SYNC` | ffprobe stream `start_time` delta vs 2 frame periods | >2/fps ⇒ **fail**; unmeasurable ⇒ warn |
| `OCR_LEGIBILITY` | tesseract on the caption band vs expected cue text (≥50 % normalized match) | warn; **appended only when `OCR_PATH` is configured** (engine absent ⇒ check not applicable, not reported) |
| `PIXEL_NONBLANK` | frame at the longest cue's midpoint, crop = caption safe rect, white-pixel coverage ∈ [0.02 %, 60 %] | warn only (contrast-based; documented limitation) |
| `SUBTITLE_STREAM` | no subtitle stream on the burned-in profile | present ⇒ warn |

Decisions (recorded in `qa-warnings.md` D-QA-W2):

- Single typed-argv ffmpeg pass (`blackdetect,freezedetect` + `volumedetect,loudnorm`)
  plus one raw-frame extraction; every parser is fail-soft (`warn`, never a
  throw) so a media-analysis failure can never fail a render that M1 verifies.
- `ffmpegPath` joins `QaInput` (from `RenderPolicy`, server-resolved — never
  document-derived); the failure path (`QA_CHECK_IDS.slice(2)`) covers the
  new IDs automatically.
- The closed set grows 13 → **21**; `checks ≤ 32` still holds. OCR is the
  only conditional ID (opt-in engine) so existing `pass`/`completed`
  outcomes for conforming renders are preserved (fixtures peak at −18 dB,
  integrated ≈ −21.75 LUFS, testsrc2 video → no black/frozen).

Tests: `render-qa-gate.spec.ts` closed-set 13 → 21, `TEST-QA-FR016` rewritten
to pin M5 coverage instead of the delta, new `qa-m5.spec.ts` for parsers and
thresholds (pure/fast), real-render assertions that the M5 checks appear with
the expected statuses.

Docs: `EDIT-DOCUMENT.md` §12.1 enum + §12.2 scope, `qa-warnings.md` D-QA-W2,
qa.ts header.

## D2 — Ranking persistence + extra dimensions (FR-009)

- One unified ranking pass over **all** candidates (retention, fallback,
  semantic) after discovery, using the versioned `OBJECTIVE_PROFILES` weights;
  persisted `rank` becomes that order (today it is insertion order).
- Persist per-scene `scoreBreakdown` (dimension → value + contribution),
  `weightsVersion` and a human-readable `explanation` in `analysisJson`.
- Add the FR-009 dimensions missing from the shared profile weight set
  (information value, emotional engagement, visual/audio engagement,
  redundancy) so ranking explanations cover FR-009's full dimension list.

## D3 — Media-prep derivatives (FR-006)

Extend stage 03 (`executePreparation`) with idempotent per-derivative
generation, each persisted as its own `MediaAsset` row (kind `audio`,
`proxy`, `poster`, `thumbnail`, `shot-boundaries`):

- audio extraction (wav 16 kHz mono for transcription),
- low-resolution proxy mp4,
- poster frame + N timeline thumbnails,
- shot-boundary detection (`select='gt(scene,…)'`, typed argv) stored as a
  JSON asset.

Existing `kind: "source"` short-circuit becomes per-derivative so a partially
completed preparation resumes without redoing the source hash.

## D4 — Composition keyframes (FR-012 P0)

- Timestamped crop keyframes emitted by the composition planner (centered
  crop today → per-scene focal keyframes), stored versioned on the clip's
  composition artifact.
- Smooth (eased, fps-quantized) crop movement between keyframes in the
  renderer's crop filter; manual crop override supersedes generated
  keyframes non-destructively.
