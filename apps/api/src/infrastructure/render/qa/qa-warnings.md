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
