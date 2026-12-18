# Video Production Engine

## 1. Responsibilities

Convert an approved source interval into a professionally composed, captioned, rendered and validated short-form video.

The engine is deterministic where possible. AI produces structured plans; typed renderers execute them.

## 2. Composition modes

P0:
- Existing vertical.
- Center crop.
- User-adjustable focal point.
- 9:16 output.
- Safe-area overlays.

P1:
- Single speaker tracking.
- Active speaker framing.
- Split screen.
- Screen-focused tutorial.
- Picture-in-picture.
- Object tracking.
- Multi-person layouts.

Composition must not assume that faces are always the important subject. For gaming, screen recordings and demonstrations, the target may be screen content or an object.

## 3. Composition contract

```ts
interface CompositionKeyframe {
  timestamp: number;
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  targetType: "speaker" | "object" | "screen" | "manual" | "center";
  confidence?: number;
}

interface CompositionPlan {
  id: string;
  clipId: string;
  outputAspectRatio: "9:16";
  keyframes: CompositionKeyframe[];
  trackingProvider?: string;
  version: number;
}
```

Coordinates must have a documented normalized coordinate system. Validate crop bounds and smooth transitions.

## 4. Caption engine

Caption data is independent from rendered pixels.

Requirements:
- Word-level and sentence-level timing.
- Line wrapping.
- Punctuation.
- Keyword emphasis.
- Style presets.
- Caption position and safe areas.
- Manual text/timing edits.
- SRT/VTT export.
- Arabic shaping and bidirectional layout.
- Mixed Arabic-English text.
- Font fallback and glyph coverage.

Arabic acceptance corpus must include connected letters, diacritics where applicable, punctuation, Latin brand names, numerals and mixed-direction lines.

### Implementation note (current, B2)

**Transcript → cues.** `generateCuesFromTranscript` in
`packages/shared/src/content/captions.ts` converts the Stage 04 transcript
(`TranscriptSegment[]`, second-based) into a `CaptionTrack` (millisecond-based)
that satisfies the edit-document invariants I-11…I-15 by construction:

- direction comes from the segment's `direction` or BCP-47 language, never from
  the text, so code-switching stays correct per segment;
- cue ids are deterministic (`cue-0000`, …), so regeneration is idempotent;
- text is chunked word-aware at `maxCharsPerCue` (default 30) and never split
  mid-word; a window too short for one cue per chunk collapses to a single cue;
- timing is normalised to be sorted and non-overlapping even for unsorted or
  overlapping transcript input.

The generator is pure. Since B7 it is wired to the server through
`POST /api/v1/clips/:clipId/captions/seed`, which projects the transcript into
the clip's timeline window before generating (cue times stay inside
`[0, duration]`, invariant I-11) and is reachable from the native editor.

**Arabic rendering.** Probes on the supported FFmpeg build (6.1) show that
`drawtext` **cannot render Arabic correctly**: with `text_shaping=1` the letters
are connected but drawn in logical (LTR) order, and with `text_shaping=0` the
visual RTL order is kept but every letter is isolated — shaping and bidi are
mutually exclusive there, and no font choice changes that. libass performs both,
so:

- the **v1 render path** serialises `CaptionTrack` to ASS
  (`shared/edit-document/captions/ass.ts`) and renders with the bundled fonts
  through `fontsdir` — unchanged by B2;
- the **legacy path** (`FfmpegService.overlayCaptions`) now routes any caption
  containing Arabic through a generated ASS document
  (`infrastructure/external/caption-ass.ts`) with the bundled Noto Sans Arabic,
  compositing LTR captions first when a document is mixed. LTR-only documents
  keep the historical SRT/drawtext behaviour byte-for-byte;
- `getFontForText` no longer lets a requested Latin face win for Arabic text;
- the web preview sets `dir` + `unicode-bidi: isolate` on the caption element
  (explicit direction wins, otherwise the text decides) and the caption editor
  exposes an auto/LTR/RTL control.

**Known gaps.** SRT/VTT export endpoints are not implemented; `pop`/`slide`
animations are rendered statically in the legacy RTL pass (the LTR drawtext path
keeps them); the legacy unstyled SRT branch does not pass `fontsdir` (it only
ever runs for LTR-only captions).

## 5. Edit Decision List

```ts
interface EditDecisionList {
  id: string;
  clipId: string;
  version: number;
  source: {
    assetId: string;
    startTime: number;
    endTime: number;
  };
  output: {
    width: number;
    height: number;
    frameRate?: number;
    videoCodec: string;
    audioCodec: string;
    container: string;
  };
  compositionTrackId: string;
  captionTrackId: string;
  overlayTracks: OverlayTrack[];
  audioTrack: AudioTrack;
  effects: TypedEffect[];
  createdAt: string;
}
```

Use discriminated unions for overlay/effect types. Do not store arbitrary executable FFmpeg strings. EDL schema must be versioned and validated.

## 6. Editing actions

All manual and AI edits use typed operations:
- `SetClipRange`
- `SetCropKeyframe`
- `SetCompositionMode`
- `UpdateCaptionText`
- `UpdateCaptionTiming`
- `SetCaptionStyle`
- `AddOverlay`
- `RemoveOverlay`
- `SetAudioMix`
- `SetTransition`
- `SetOutputProfile`

Each operation:
- Has a schema.
- Is authorized.
- Is validated against EDL.
- Is undoable.
- Creates an immutable history entry.
- Can be replayed or reversed where practical.

## 7. Rendering

**Implemented (verified, C7):** server FFmpeg is the primary — currently the
only — execution path for every render operation (PRD §16 decision record,
audit §9/S-7). Renders run on the render worker queue, never inside an HTTP
request.

**Deferred to P2:** browser rendering using WebCodecs/WebGPU for compatible
preview and export scenarios. No browser rendering code exists in the
repository today; do not present it as a working capability. When it is
implemented, capability detection is mandatory (not all browser environments
support every codec/API) and the server path must remain the fallback when
the browser environment is unsupported or unreliable.

Initial export profile proposal:
- MP4.
- H.264 video.
- AAC audio.
- 1080×1920.
- 9:16.
- Frame rate source-compatible where feasible.

Record EDL version, source checksum, renderer version, encoding settings and output checksum.

## 8. Quality assurance

### Technical
- Decode success.
- Container/codec.
- Duration.
- Dimensions/aspect.
- Audio/video streams.
- A/V sync.
- Black/frozen frames.
- Audio clipping.

### Visual
- Subject/object visibility.
- Crop jitter.
- Caption legibility and safe areas.
- Overlay collision.
- Unexpected empty frames.

### Content
- Natural opening/ending.
- Speech/caption alignment.
- Meaning preserved.
- No major omissions.

Classify results as pass, warning, fail or user-review-required. QA must store evidence and not just a single opaque score.

## 9. Resource controls

- Dedicated worker process/container for FFmpeg.
- CPU/memory/disk limits.
- Concurrency per machine.
- Temporary storage quotas.
- Timeouts.
- Cancellation.
- Cleanup on success/failure.
- Prevent untrusted media from exhausting worker resources.
