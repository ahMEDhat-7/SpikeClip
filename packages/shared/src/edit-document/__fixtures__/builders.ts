/**
 * Appendix E golden-vector fixtures (v2.2 spec, "Appendix E — Golden hash
 * vectors").
 *
 * Fixtures are defined as deltas over the documented shared source. The
 * spec table pins canonical byte counts and SHA-256 digests; cue timings
 * that the spec does not name are pinned HERE and validated against those
 * anchors (a wrong choice changes the canonical byte count and fails the
 * tests).
 *
 * Vector status (spec Appendix E): these are REFERENCE vectors produced
 * by an independent RFC 8785 reference canonicalizer during planning. The
 * implementation must reproduce them byte-for-byte; a mismatch is an
 * implementation defect, not grounds to change the vector (Appendix B
 * item 14: do not claim these were produced by the final implementation).
 */
import type { EditDocumentV1 } from "../schema";

const SHA256 = "b70b7c99ad77e84719e319f71b6eab802aadeedc9c42922b985cef4ec4fc96e8" as const;

export const styleDefault = {
  id: "style-default",
  fontFamilyKey: "inter" as const,
  fontSizePx: 64,
  bold: false,
  italic: false,
  primaryColor: "#FFFFFF",
  outlineColor: "#000000",
  outlineWidthPx: 4,
  alignment: "bottom-center" as const,
  maxLineChars: 32,
};

export const styleAr = {
  id: "style-ar",
  fontFamilyKey: "noto-sans-arabic" as const,
  fontSizePx: 60,
  bold: false,
  italic: false,
  primaryColor: "#FFFFFF",
  outlineColor: "#000000",
  outlineWidthPx: 4,
  alignment: "bottom-center" as const,
  maxLineChars: 32,
};

export const styleEn = {
  id: "style-en",
  fontFamilyKey: "inter" as const,
  fontSizePx: 64,
  bold: false,
  italic: false,
  primaryColor: "#FFFFFF",
  outlineColor: "#000000",
  outlineWidthPx: 4,
  alignment: "bottom-center" as const,
  maxLineChars: 32,
};

const sharedSource = {
  assetId: "asset-source-1",
  sha256: SHA256,
  width: 1920,
  height: 1080,
  rotation: 0 as const,
  sampleAspectRatio: "1:1",
  pixelFormat: "yuv420p",
  variableFrameRate: false,
};

interface BaseOverrides {
  readonly durationMs?: number;
  readonly fps?: number;
  readonly hasAudio: boolean;
  readonly sourceStartMs: number;
  readonly sourceEndMs: number;
  readonly cropOverride?: Partial<EditDocumentV1["video"]["crop"]>;
  readonly audio: EditDocumentV1["audio"];
  readonly defaultStyleId: string;
  readonly styles: EditDocumentV1["captions"]["styles"];
  readonly cues: EditDocumentV1["captions"]["cues"];
  readonly metadata: EditDocumentV1["metadata"];
}

function baseDoc(o: BaseOverrides): EditDocumentV1 {
  return {
    schemaVersion: "1",
    timebase: "ms",
    source: {
      ...sharedSource,
      durationMs: o.durationMs ?? 3600000,
      fps: o.fps ?? 30,
      hasAudio: o.hasAudio,
      audioSampleRate: o.hasAudio ? 48000 : null,
      audioChannels: o.hasAudio ? 2 : null,
    },
    output: { profileId: "vertical-1080x1920", profileVersion: 1 },
    video: {
      segments: [
        {
          id: "seg-1",
          sourceStartMs: o.sourceStartMs,
          sourceEndMs: o.sourceEndMs,
          durationMs: o.sourceEndMs - o.sourceStartMs,
          timelineStartMs: 0,
        },
      ],
      crop: { x: 0.3418, y: 0, width: 0.3164, height: 1, ...(o.cropOverride ?? {}) },
    },
    audio: o.audio,
    captions: {
      defaultStyleId: o.defaultStyleId,
      styles: o.styles,
      cues: o.cues,
    },
    metadata: o.metadata,
  };
}

const srcAudio = (gainDb: number): EditDocumentV1["audio"] => ({
  kind: "source",
  sourceAssetId: "asset-source-1",
  gainDb,
  muted: false,
});

// — fixture-0-minimal-silent —
export const fixtureZero: EditDocumentV1 = baseDoc({
  hasAudio: false,
  sourceStartMs: 12000,
  sourceEndMs: 42000,
  audio: { kind: "none" },
  defaultStyleId: "style-default",
  styles: [styleDefault],
  cues: [],
  metadata: { "spikeclip.locale": "en" },
});

// — fixture-1-arabic-mixed —
// Cue timings pinned by the Appendix E canonical-byte anchor (1501 bytes):
// cue-a [8000,15000), cue-b [15000,22000) — inside the 30000 ms segment,
// non-overlapping, (startMs,endMs,id) sorted.
export const fixtureOne: EditDocumentV1 = baseDoc({
  hasAudio: true,
  sourceStartMs: 12000,
  sourceEndMs: 42000,
  audio: srcAudio(0),
  defaultStyleId: "style-ar",
  styles: [styleAr, styleEn],
  cues: [
    {
      id: "cue-a",
      startMs: 8000,
      endMs: 15000,
      text: "مرحبا بكم في SpikeClip، نبدأ الآن.",
      language: "ar",
      direction: "rtl",
      styleId: "style-ar",
    },
    {
      id: "cue-b",
      startMs: 15000,
      endMs: 22000,
      text: "This part is English, then نعود للعربية.",
      language: "ar",
      direction: "rtl",
      styleId: "style-ar",
    },
  ],
  metadata: { "spikeclip.locale": "ar" },
});

// — fixture-2a-nfd-input — RAW NFD: "Cafe" + combining acute U+0301.
// Negative-test vector: parseEditDocument normalizes it to 2b; the NFD
// form must never be persisted or hashed.
export const fixture2aNfdText = `Cafe\u0301`;
export const fixtureTwoANfd: EditDocumentV1 = baseDoc({
  hasAudio: true,
  sourceStartMs: 12000,
  sourceEndMs: 42000,
  audio: srcAudio(0),
  defaultStyleId: "style-default",
  styles: [styleDefault],
  cues: [
    {
      id: "cue-a",
      startMs: 12000,
      endMs: 22000,
      text: fixture2aNfdText,
      language: "en",
      direction: "ltr",
      styleId: "style-default",
    },
  ],
  metadata: { "spikeclip.locale": "en" },
});

// — fixture-2b-nfc-persisted — "Café" (U+00E9), the persisted/hashed form.
// Cue timings pinned by the 1099-byte anchor: cue-a [12000,22000).
export const fixtureTwoB: EditDocumentV1 = baseDoc({
  hasAudio: true,
  sourceStartMs: 12000,
  sourceEndMs: 42000,
  audio: srcAudio(0),
  defaultStyleId: "style-default",
  styles: [styleDefault],
  cues: [
    {
      id: "cue-a",
      startMs: 12000,
      endMs: 22000,
      text: "Caf\u00e9",
      language: "en",
      direction: "ltr",
      styleId: "style-default",
    },
  ],
  metadata: { "spikeclip.locale": "en" },
});

// — fixture-3-zwj-zwnj —
// "می" + U+200C + "خواهم" ; "خانواده" + U+200D + "ها"
// Cue timings pinned by the 1237-byte anchor: cue-a [8000,16000), cue-b [16000,24000).
export const fixtureThree: EditDocumentV1 = baseDoc({
  hasAudio: true,
  sourceStartMs: 12000,
  sourceEndMs: 42000,
  audio: srcAudio(0),
  defaultStyleId: "style-ar",
  styles: [styleAr],
  cues: [
    {
      id: "cue-a",
      startMs: 8000,
      endMs: 16000,
      text: "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645",
      language: "ar",
      direction: "rtl",
      styleId: "style-ar",
    },
    {
      id: "cue-b",
      startMs: 16000,
      endMs: 24000,
      text: "\u062e\u0627\u0646\u0648\u0627\u062f\u0647\u200d\u0647\u0627",
      language: "ar",
      direction: "rtl",
      styleId: "style-ar",
    },
  ],
  metadata: { "spikeclip.locale": "ar" },
});

// — fixture-4-numeric-edge — no cues: fully determined, no timing guess.
export const fixtureFour: EditDocumentV1 = baseDoc({
  hasAudio: true,
  durationMs: 2147483647,
  fps: 29.97,
  sourceStartMs: 0,
  sourceEndMs: 90000,
  cropOverride: { x: 0.0625 },
  audio: srcAudio(-6.5),
  defaultStyleId: "style-default",
  styles: [styleDefault],
  cues: [],
  metadata: { "spikeclip.locale": "en" },
});

// — profile-vertical-1080x1920-v1 (§8.1 profile object) —
export const profileV1 = {
  id: "vertical-1080x1920",
  version: 1,
  width: 1080,
  height: 1920,
  fps: 30,
  video: {
    codec: "h264",
    profile: "high",
    level: "4.0",
    bitrateKbps: 8000,
    maxBitrateKbps: 8000,
    bufsizeKbps: 16000,
    keyframeIntervalFrames: 60,
    preset: "medium",
    colourPrimaries: "bt709",
    colourTransfer: "bt709",
    colourMatrix: "bt709",
    colourRange: "tv",
    sampleAspectRatio: "1:1",
    pixelFormat: "yuv420p",
  },
  audio: {
    codec: "aac",
    profile: "lc",
    bitrateKbps: 128,
    sampleRateHz: 48000,
    channels: 2,
    keepSilentWhenMuted: true,
  },
  container: { format: "mp4", faststart: true },
  safeArea: {
    caption: { x: 0.06, y: 0.64, width: 0.88, height: 0.28 },
    title: { x: 0.06, y: 0.05, width: 0.88, height: 0.12 },
  },
  maxDurationMs: 90000,
};

// — artifact-manifest-render —
export const artifactManifest = {
  type: "render",
  version: 1,
  mediaSha256: SHA256,
  payload: null,
};

/**
 * Spec-table anchors from an independent reference canonicalizer (planning
 * time). `workedCanonical` (where present) is the exact canonical byte
 * string from the spec.
 */
export const GOLDEN_EXPECTATIONS: ReadonlyArray<{
  readonly name: string;
  readonly canonicalBytes: number;
  readonly sha256: string;
  readonly workedCanonical?: string;
}> = [
  {
    name: "fixture-0-minimal-silent",
    canonicalBytes: 926,
    sha256: "4e44255620f4fb54d4d22f744e4b9659543f1e05a0e33ddb8bd983c961296ca2",
    workedCanonical:
      '{"audio":{"kind":"none"},"captions":{"cues":[],"defaultStyleId":"style-default","styles":[{"alignment":"bottom-center","bold":false,"fontFamilyKey":"inter","fontSizePx":64,"id":"style-default","italic":false,"maxLineChars":32,"outlineColor":"#000000","outlineWidthPx":4,"primaryColor":"#FFFFFF"}]},"metadata":{"spikeclip.locale":"en"},"output":{"profileId":"vertical-1080x1920","profileVersion":1},"schemaVersion":"1","source":{"assetId":"asset-source-1","audioChannels":null,"audioSampleRate":null,"durationMs":3600000,"fps":30,"hasAudio":false,"height":1080,"pixelFormat":"yuv420p","rotation":0,"sampleAspectRatio":"1:1","sha256":"b70b7c99ad77e84719e319f71b6eab802aadeedc9c42922b985cef4ec4fc96e8","variableFrameRate":false,"width":1920},"timebase":"ms","video":{"crop":{"height":1,"width":0.3164,"x":0.3418,"y":0},"segments":[{"durationMs":30000,"id":"seg-1","sourceEndMs":42000,"sourceStartMs":12000,"timelineStartMs":0}]}}',
  },
  {
    name: "fixture-1-arabic-mixed",
    canonicalBytes: 1501,
    sha256: "428557284a0f81f68011b35d2451f2ecced404ee50c9b44a6bf00dff30a76f26",
  },
  {
    name: "fixture-2b-nfc-persisted",
    canonicalBytes: 1099,
    sha256: "88cab64e70e564efba997155acfa5c75688581a676aaf5117f5179a8492a750b",
  },
  {
    name: "fixture-3-zwj-zwnj",
    canonicalBytes: 1237,
    sha256: "b80f0966d670c7a7abdb8592d9e7ef6754b0a260488fda0e9e7472c4079b7cd7",
  },
  {
    name: "fixture-4-numeric-edge",
    canonicalBytes: 988,
    sha256: "fae6ff50b0b6f290fb29da9f40f56339928bbf60f6fdee7907054bf1e800ec7c",
  },
  {
    name: "profile-vertical-1080x1920-v1",
    canonicalBytes: 692,
    sha256: "a93090b81d3ab83ade09067e9eb749916b589e2d57cb61b54248cbe83b560d9a",
    workedCanonical:
      '{"audio":{"bitrateKbps":128,"channels":2,"codec":"aac","keepSilentWhenMuted":true,"profile":"lc","sampleRateHz":48000},"container":{"faststart":true,"format":"mp4"},"fps":30,"height":1920,"id":"vertical-1080x1920","maxDurationMs":90000,"safeArea":{"caption":{"height":0.28,"width":0.88,"x":0.06,"y":0.64},"title":{"height":0.12,"width":0.88,"x":0.06,"y":0.05}},"version":1,"video":{"bitrateKbps":8000,"bufsizeKbps":16000,"codec":"h264","colourMatrix":"bt709","colourPrimaries":"bt709","colourRange":"tv","colourTransfer":"bt709","keyframeIntervalFrames":60,"level":"4.0","maxBitrateKbps":8000,"pixelFormat":"yuv420p","preset":"medium","profile":"high","sampleAspectRatio":"1:1"},"width":1080}',
  },
  {
    name: "artifact-manifest-render",
    canonicalBytes: 125,
    sha256: "419d541123ef400698981ad49222631c02e4d0efa7ebea3d7f5c904efc3d682d",
    workedCanonical:
      '{"mediaSha256":"b70b7c99ad77e84719e319f71b6eab802aadeedc9c42922b985cef4ec4fc96e8","payload":null,"type":"render","version":1}',
  },
];
