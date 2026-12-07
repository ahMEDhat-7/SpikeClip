/**
 * Immutable, versioned render-profile registry (v2.2 §8.1–§8.2).
 *
 * Pure module (PROP-01): imports only local modules. Profiles are
 * code-defined, immutable and hashed; a published entry is never edited —
 * any change is a new `version` with a new `profileHash` (PROP-11,
 * PROP-18). The registry satisfies the reducer's `ProfileRegistryView`
 * (H-07): a pure lookup, no I/O.
 */
import { hashDocument, type DigestPort } from "./hash";
import type { ProfileRecordView, ProfileRegistryView } from "./reducer";

/** §8.1 canonical `vertical-1080x1920` v1 profile shape. */
export interface RenderProfile {
  readonly id: "vertical-1080x1920";
  readonly version: 1;
  readonly width: 1080;
  readonly height: 1920;
  /** Fixed in the v1 profile; the only fps used for quantization (§8.1). */
  readonly fps: 30;
  readonly video: {
    readonly codec: "h264";
    readonly profile: "high";
    readonly level: "4.0";
    readonly pixelFormat: "yuv420p";
    readonly bitrateKbps: 8000;
    readonly maxBitrateKbps: 8000;
    readonly bufsizeKbps: 16000;
    readonly keyframeIntervalFrames: 60;
    readonly preset: "medium";
    readonly colourPrimaries: "bt709";
    readonly colourTransfer: "bt709";
    readonly colourMatrix: "bt709";
    readonly colourRange: "tv";
    readonly sampleAspectRatio: "1:1";
  };
  readonly audio: {
    readonly codec: "aac";
    readonly profile: "lc";
    readonly bitrateKbps: 128;
    readonly sampleRateHz: 48000;
    readonly channels: 2;
    readonly keepSilentWhenMuted: true;
  };
  readonly container: { readonly format: "mp4"; readonly faststart: true };
  readonly safeArea: {
    readonly caption: { readonly x: 0.06; readonly y: 0.64; readonly width: 0.88; readonly height: 0.28 };
    readonly title: { readonly x: 0.06; readonly y: 0.05; readonly width: 0.88; readonly height: 0.12 };
  };
  readonly maxDurationMs: 90000;
}

/**
 * §8.1 registry. Code-defined and immutable: adding an entry (or a new
 * version of an existing id) is the only way to change render behaviour,
 * and it necessarily produces a new `profileHash`.
 */
export const RENDER_PROFILES = {
  "vertical-1080x1920": {
    1: {
      id: "vertical-1080x1920",
      version: 1,
      width: 1080,
      height: 1920,
      fps: 30,
      video: {
        codec: "h264",
        profile: "high",
        level: "4.0",
        pixelFormat: "yuv420p",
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
    } satisfies RenderProfile,
  },
} as const;

type ProfileVersions = Readonly<Record<number, RenderProfile>>;

/**
 * Explicit registry index. A new published profile id is added here (and
 * nowhere else); unknown ids resolve to `null` (never throw, never
 * guess a default).
 */
function versionsOf(profileId: string): ProfileVersions | null {
  if (profileId === "vertical-1080x1920") {
    return RENDER_PROFILES[profileId];
  }
  return null;
}

/** Published `{id, version}` entry, or null when not published. */
export function getPublishedProfile(profileId: string, version: number): RenderProfile | null {
  const versions = versionsOf(profileId);
  if (versions === null) {
    return null;
  }
  return versions[version] ?? null;
}

/** Current (never-retired) version of a published profile id, or null. */
export function currentProfile(profileId: string): RenderProfile | null {
  const versions = versionsOf(profileId);
  if (versions === null) {
    return null;
  }
  const ids = Object.keys(versions)
    .map(Number)
    .sort((a, b) => b - a);
  const newest = ids[0];
  return newest === undefined ? null : (versions[newest] ?? null);
}

/** Immutable profile lookup for `applyCommands` (v2.2 §5.2, H-07). */
export const PROFILE_REGISTRY: ProfileRegistryView = {
  get(profileId: string): ProfileRecordView | null {
    const current = currentProfile(profileId);
    if (current === null) {
      return null;
    }
    return {
      id: current.id,
      version: current.version,
      width: current.width,
      height: current.height,
      maxDurationMs: current.maxDurationMs,
    };
  },
};

/**
 * §8.2 `profileHash` = `sha256(JCS(profile))`, 64 lowercase hex.
 * The digest is injected (`DigestPort`); this module stays free of any
 * concrete hash implementation.
 */
export async function computeProfileHash(profile: RenderProfile, digest: DigestPort): Promise<string> {
  // `hashDocument` canonicalizes with the same JCS implementation used for
  // documents (the canonicalizer accepts any validated JSON value,
  // profile objects included), then digests the bytes.
  return hashDocument(profile, digest);
}
