import {
  ProjectSettingsSchema,
  DEFAULT_PROJECT_SETTINGS,
  coerceProjectSettings,
  STAGE_ORDER,
  AUTO_STAGES,
  DURATION_PROFILE_RANGE,
  PipelineStage,
  optimizeBoundaries,
} from "../pipeline";
import type { TranscriptSegment } from "../content/transcript";

const seg = (start: number, end: number, text = "hello"): TranscriptSegment => ({
  start,
  end,
  text,
});

/** n contiguous one-second "sentences" starting at t=0. */
const sentences = (n: number): TranscriptSegment[] =>
  Array.from({ length: n }, (_, i) => seg(i, i + 1, `sentence ${i}`));

describe("pipeline constants", () => {
  it("keeps STAGE_ORDER free of duplicates and containing every stage", () => {
    expect(new Set(STAGE_ORDER).size).toBe(STAGE_ORDER.length);
    expect(STAGE_ORDER.length).toBe(Object.keys(PipelineStage).length);
  });

  it("only chains stages that are a prefix of STAGE_ORDER", () => {
    const orderIndex = new Map(STAGE_ORDER.map((s, i) => [s, i]));
    let last = -1;
    for (const stage of AUTO_STAGES) {
      const idx = orderIndex.get(stage) as number;
      expect(idx).toBeGreaterThan(last);
      last = idx;
    }
  });

  it("maps every duration profile to a valid window", () => {
    for (const [profile, range] of Object.entries(DURATION_PROFILE_RANGE)) {
      expect(range.minSec).toBeGreaterThan(0);
      expect(range.maxSec).toBeGreaterThan(range.minSec);
      expect(profile.length).toBeGreaterThan(0);
    }
  });
});

describe("ProjectSettingsSchema", () => {
  it("accepts a full valid payload", () => {
    const parsed = ProjectSettingsSchema.parse({
      mode: "automatic",
      language: "ar",
      clipCount: 8,
      durationProfile: "45-60",
      objective: "educational",
      outputProfile: "vertical-916",
      minQuality: 0.7,
      includeHeatmap: false,
    });
    expect(parsed.mode).toBe("automatic");
    expect(parsed.clipCount).toBe(8);
  });

  it("fills defaults on an empty object", () => {
    expect(ProjectSettingsSchema.parse({})).toEqual(DEFAULT_PROJECT_SETTINGS);
  });

  it("rejects out-of-bounds clipCount", () => {
    expect(ProjectSettingsSchema.safeParse({ clipCount: 0 }).success).toBe(false);
    expect(ProjectSettingsSchema.safeParse({ clipCount: 21 }).success).toBe(false);
    expect(ProjectSettingsSchema.safeParse({ clipCount: 3.5 }).success).toBe(false);
  });

  it("rejects unknown enums and out-of-range minQuality", () => {
    expect(ProjectSettingsSchema.safeParse({ mode: "sideways" }).success).toBe(false);
    expect(
      ProjectSettingsSchema.safeParse({ durationProfile: "30-60x" }).success,
    ).toBe(false);
    expect(ProjectSettingsSchema.safeParse({ minQuality: 1.5 }).success).toBe(false);
    expect(ProjectSettingsSchema.safeParse({ minQuality: -0.1 }).success).toBe(false);
  });

  it("coerces a partial payload over defaults but fails on a bad one", () => {
    expect(coerceProjectSettings({ clipCount: 3 })).toEqual({
      ...DEFAULT_PROJECT_SETTINGS,
      clipCount: 3,
    });
    expect(coerceProjectSettings({ clipCount: 99 })).toBeNull();
    expect(coerceProjectSettings(null)).toEqual(DEFAULT_PROJECT_SETTINGS);
  });
});

describe("optimizeBoundaries", () => {
  it("snaps a mid-sentence start to the segment boundary", () => {
    const result = optimizeBoundaries({
      startTime: 2.3,
      endTime: 40.1,
      segments: sentences(120),
      durationProfile: "30-60",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.startTime).toBe(2);
      expect(result.endTime).toBe(41); // 40.1 snaps forward to the sentence end at 41
      expect(result.changed).toBe(true);
      expect(result.duration).toBeGreaterThanOrEqual(30);
    }
  });

  it("leaves an already-conforming window untouched", () => {
    const result = optimizeBoundaries({
      startTime: 5,
      endTime: 40,
      segments: sentences(120),
      durationProfile: "30-60",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.changed).toBe(false);
      expect(result.startTime).toBe(5);
      expect(result.endTime).toBe(40);
    }
  });

  it("clamps a too-long window to the profile maximum", () => {
    const result = optimizeBoundaries({
      startTime: 1,
      endTime: 200,
      segments: sentences(120),
      durationProfile: "15-30",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.duration).toBeLessThanOrEqual(30 + 0.05);
      expect(result.endTime - result.startTime).toBeLessThanOrEqual(30.05);
    }
  });

  it("rejects a candidate with no positive duration", () => {
    const result = optimizeBoundaries({
      startTime: 5,
      endTime: 5,
      segments: sentences(120),
      durationProfile: "30-60",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("no positive duration");
  });

  it("rejects when there is no coherent content to reach the minimum", () => {
    // A lone 2-second sentence cannot become a 30s clip: no boundary exists
    // beyond it, so extension must NOT fabricate a silent window.
    const result = optimizeBoundaries({
      startTime: 0,
      endTime: 2,
      segments: [seg(0, 2)],
      durationProfile: "30-60",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("coherent content");
  });

  it("rejects a window that reaches the minimum but has no spoken content", () => {
    // One sentence at t=0..1, candidate spans 0..40 of otherwise-silent media.
    const result = optimizeBoundaries({
      startTime: 0,
      endTime: 40,
      segments: [seg(0, 1)],
      durationProfile: "30-60",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("no transcript content");
  });

  it("works without a transcript (no snapping, still clamps)", () => {
    const result = optimizeBoundaries({
      startTime: 0,
      endTime: 120,
      segments: [],
      durationProfile: "30-60",
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.duration).toBeLessThanOrEqual(60.05);
  });

  it("extends a short window into neighbouring transcript to reach the minimum", () => {
    const result = optimizeBoundaries({
      startTime: 10.2,
      endTime: 13.4,
      segments: sentences(40),
      durationProfile: "30-60",
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.duration).toBeGreaterThanOrEqual(30 - 0.05);
  });
});
