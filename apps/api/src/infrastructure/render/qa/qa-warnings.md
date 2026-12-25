# M1-09 — QA warning-mark decision (implementation decision, recorded per AGENTS.md)

**Spec source:** `EDIT-DOCUMENT.md` §12.2 — *"In M1 (blocking unless marked
warn): … caption track rendered (expected cue count in the compiled plan);
every caption rectangle inside `safeArea.caption`."*

The spec does **not** name which of the 13 check IDs carry the `warn` mark
and does not define how "every caption rectangle" is measured in M1. This
document records the implementation decision so the QA gate is auditable:

## Decision D-QA-W1 — Warn mark

Only the two caption checks are marked **warn** (non-blocking); the other
eleven (FILE_READABLE, CONTAINER_MP4, VIDEO_CODEC_H264,
PIXEL_FORMAT_YUV420P, DIMENSIONS_EXACT, SAR_1_1, FPS_MATCH, AUDIO_PRESENT,
AUDIO_AAC_LC, AUDIO_48K_STEREO, DURATION_TOLERANCE) are **blocking**:

| Check | M1 measurement | Why warn |
|---|---|---|
| `CAPTION_TRACK_RENDERED` | Compiled-plan cue count vs expected (server-emitted ASS is the source of truth; the rendered mp4 has no decodable subtitle stream — captions are burned in). | A stale/regenerated ASS edge can change the count without making the media technically unusable; blocking on it would fail the render, which the spec's "pass" outcome (all blocking pass) is meant to protect. The render media itself is verified by the other 11 checks. |
| `CAPTION_SAFE_AREA` | Static geometry upper bound: per-cue estimated line height/width at the style's font size vs `safeArea.caption` in profile px. | The pixel-level assertion (non-blank glyphs, actual libass re-wrap overflow) requires frame extraction and is explicitly residual for M1-11 (BLK-012 residual 5). A conservative geometric bound that can only `warn` is the widest defensible M1 statement; `warn` keeps renders recoverable (`completed_with_warnings`) while surfacing anomalies. |

A `warn` on either caption check ⇒ report outcome `pass_with_warnings` ⇒
render status `completed_with_warnings` (I-24, §12.3). No `warn` is ever
promoted to blocking.

## Consequences

- A captioned render with well-formed captions (≤ 64 chars/line, reasonable
  font size) passes all 13 checks ⇒ `pass` ⇒ `completed` is NOT expected:
  `CAPTION_TRACK_RENDERED` comparing against itself trivially passes and
  geometry fits, so a fully conforming captioned render is `pass` ⇒
  `completed`. `completed_with_warnings` occurs on caption-count drift or
  safe-area overflow only.
- The "captions are visible and not blank" proof remains M1-11
  (non-blank-pixel assertion, BLK-012 residual 5) and M5 (OCR legibility).
  M1 does NOT claim FR-016 complete (B-12); the delta is in the completion
  report and `TEST-QA-FR016`.

## Decision D-QA-W2 — M5 warn marks (S-D D1)

`EDIT-DOCUMENT.md` §12.2 defines the M5 measurements; this records which
marks carry `warn` (non-blocking) vs `fail` (blocking) and why:

| Check | Measurement (qa-m5.ts) | Mark | Rationale |
|---|---|---|---|
| `BLACK_FRAME` | `blackdetect=d=0.1:pix_th=0.10`; ±0.25 s edge tolerance | >20 % of duration ⇒ **fail**; any ⇒ warn | Sustained black is a real defect; a short fade/tail is cosmetic. |
| `FROZEN_FRAME` | `freezedetect=n=-60dB:d=0.5`, same edges/ratio | >20 % ⇒ **fail**; any ⇒ warn | Same rationale as black frames. |
| `AUDIO_CLIP` | `volumedetect` peak ≥ −0.1 dBFS | warn | Peak at full scale indicates possible clipping, but the media still decodes and plays; loudness normalization downstream can recover it. PRD FR-016 asks for detection "where feasible", warnings separated from blocking failures. |
| `LOUDNESS` | `loudnorm` `input_i` outside [−24, −9] LUFS; silence (peak ≤ −60 dB) passes | warn | Loudness is a distribution/platform concern, not a media defect; silent fixtures (no audible signal) pass trivially. |
| `AV_SYNC` | stream `start_time` delta > 2 frame periods | **fail**; unmeasurable ⇒ warn | Persistent A/V offset makes the clip unwatchable — a media defect; AAC priming (~21 ms) fits the budget. Missing offsets cannot be verified (warn, never a silent pass). |
| `PIXEL_NONBLANK` | white-glyph coverage of the caption band ∈ [0.02 %, 60 %] | warn | Contrast-based proxy (no OCR): a busy background can mimic glyphs, so blocking on it could fail good renders. Closes the M1-11 pixel assertion as a *detection* signal. |
| `OCR_LEGIBILITY` | tesseract vs expected cue text, Dice ≥ 0.5 | warn | OCR is engine/language dependent (Arabic needs `OCR_LANG=ara` + trained data); a false negative must not block. **Conditional:** appended only when `OCR_PATH` configures an engine — absent tool ⇒ not reported (not "verified"). |
| `SUBTITLE_STREAM` | subtitle stream present on the burned-in profile | warn | Unexpected but harmless (captions are burned in); the M1 stream checks still enforce the video/audio contract. |

Fail-soft rule: every M5 analysis error (timeout, missing binary,
unparseable output) is a `warn` with a fixed literal message (M-15) —
never a throw and never a `fail`. A media-analysis problem cannot fail a
render the M1 gate verified.
