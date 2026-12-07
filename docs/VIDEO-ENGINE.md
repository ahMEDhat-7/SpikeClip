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

Two execution paths:
- Browser rendering using WebCodecs/WebGPU for compatible preview and export scenarios.
- Server FFmpeg for heavy transcodes, unsupported effects, reliability fallback and controlled production rendering.

Do not assume all browser environments support every codec/API. Capability detection is mandatory. Use server fallback when unsupported or unreliable.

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
