import { generateFallbackScenes } from "../fallback-discovery";

describe("generateFallbackScenes", () => {
  it("returns no scenes for non-positive or non-finite durations", () => {
    expect(generateFallbackScenes(0)).toEqual([]);
    expect(generateFallbackScenes(-30)).toEqual([]);
    expect(generateFallbackScenes(Number.NaN)).toEqual([]);
    expect(generateFallbackScenes(Number.POSITIVE_INFINITY)).toEqual([]);
  });

  it("returns no scenes when the half-duration clip would be under 10s", () => {
    expect(generateFallbackScenes(19)).toEqual([]);
  });

  it("derives bounded, non-overlapping scenes from duration alone", () => {
    const scenes = generateFallbackScenes(180);

    expect(scenes).toHaveLength(3);
    expect(scenes.every((s) => s.duration > 0)).toBe(true);
    expect(scenes.every((s) => s.end_time <= 180)).toBe(true);
    expect(scenes.every((s) => s.start_time < s.end_time)).toBe(true);
    expect(scenes.every((s) => s.confidence === "fallback_uniform")).toBe(true);
    expect(scenes.every((s) => s.capped === false)).toBe(true);
    // 180s / 3 segments, each capped at the 45s target duration.
    expect(scenes.map((s) => s.duration)).toEqual([45, 45, 45]);
  });

  it("favors the opening and closing segments over the middle", () => {
    const scenes = generateFallbackScenes(300);
    const scores = scenes.map((s) => s.score);

    expect(new Set(scores)).toEqual(new Set([1, 0.8]));
    expect(scores.filter((s) => s === 1)).toHaveLength(2);
    expect(scores.filter((s) => s === 0.8)).toHaveLength(1);
    // Sorted by score descending.
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(scenes.filter((s) => s.explanation.includes("opening"))).toHaveLength(1);
    expect(scenes.filter((s) => s.explanation.includes("closing"))).toHaveLength(1);
  });

  it("scales down the segment count for short videos", () => {
    const scenes = generateFallbackScenes(45);

    expect(scenes).toHaveLength(2);
    expect(scenes.every((s) => s.duration <= 45)).toBe(true);
    expect(scenes[scenes.length - 1]?.end_time).toBe(45);
  });

  it("keeps intensity values within the normalized range", () => {
    const scenes = generateFallbackScenes(600);

    for (const scene of scenes) {
      expect(scene.peak_intensity).toBeGreaterThanOrEqual(0);
      expect(scene.peak_intensity).toBeLessThanOrEqual(1);
      expect(scene.avg_intensity).toBeGreaterThanOrEqual(0);
      expect(scene.avg_intensity).toBeLessThanOrEqual(1);
    }
  });
});
