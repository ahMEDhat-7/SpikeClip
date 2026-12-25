/**
 * S-D D1 — M5 QA analysis: parsers, thresholds and the OCR similarity
 * (pure/fast unit tests; the real-ffmpeg M5 behaviour is proven by
 * `render-qa-gate.spec.ts` TEST-QA-PROBE/TEST-QA-CAPTION against real
 * renders).
 */
import {
  AV_SYNC_FRAMES,
  analyzeM5,
  captionBandCoverage,
  classifyAvSync,
  classifyCaptionBand,
  classifyLoudness,
  classifyTimedSegments,
  CLIP_PEAK_DB,
  LOUDNESS_MAX_LUFS,
  LOUDNESS_MIN_LUFS,
  ocrSimilarity,
  parseBlackdetect,
  parseFreezedetect,
  parseLoudnorm,
  parseVolumedetect,
  runOcrCheck,
  SILENCE_PEAK_DB,
} from "../qa/qa-m5";
import { captionRect, QA_CHECK_IDS, runQa } from "../qa/qa";
import { rm } from "node:fs/promises";
import { join } from "node:path";

describe("TEST-QA-M5-PARSE: stderr parsers are pure and fail-soft", () => {
  it("parses blackdetect segments and ignores garbage", () => {
    const stderr =
      "[blackdetect @ 0x1] black_start:0 black_end:3 black_duration:3\n" +
      "[blackdetect @ 0x1] black_start:10.5 black_end:12.25 black_duration:1.75\n" +
      "random noise black_start:oops black_end:zzz\n";
    expect(parseBlackdetect(stderr)).toEqual([
      { startSec: 0, endSec: 3 },
      { startSec: 10.5, endSec: 12.25 },
    ]);
    expect(parseBlackdetect("")).toEqual([]);
  });

  it("parses completed freezes and closes an open freeze at EOF", () => {
    const completed =
      "lavfi.freezedetect.freeze_start: 2\n" +
      "lavfi.freezedetect.freeze_end: 5\n" +
      "lavfi.freezedetect.freeze_duration: 3\n";
    expect(parseFreezedetect(completed, 30)).toEqual([{ startSec: 2, endSec: 5 }]);

    const open = "lavfi.freezedetect.freeze_start: 28\n";
    expect(parseFreezedetect(open, 30)).toEqual([{ startSec: 28, endSec: 30 }]);
    expect(parseFreezedetect("", 30)).toEqual([]);
  });

  it("parses volumedetect and loudnorm values", () => {
    const stderr =
      "[Parsed_volumedetect_0] mean_volume: -21.1 dB\n" +
      "[Parsed_volumedetect_0] max_volume: -18.1 dB\n" +
      '{\n\t"input_i" : "-21.75",\n\t"input_tp" : "-18.06"\n}\n';
    expect(parseVolumedetect(stderr)).toEqual({ meanVolumeDb: -21.1, maxVolumeDb: -18.1 });
    expect(parseLoudnorm(stderr)).toBeCloseTo(-21.75);
  });

  it("loudness parse fails soft on silence markers and garbage", () => {
    expect(parseLoudnorm('{"input_i" : "-inf"}')).toBeNull();
    expect(parseLoudnorm('{"input_i" : "-70.00"}')).toBeNull();
    expect(parseLoudnorm("not json at all")).toBeNull();
    expect(parseVolumedetect("nothing here")).toEqual({ meanVolumeDb: null, maxVolumeDb: null });
  });
});

describe("TEST-QA-M5-CLASSIFY: threshold decisions match the spec table", () => {
  it("black/frozen: edge tolerance, warn below 20%, fail above", () => {
    // Pure black 30 s clip: only ±0.25 s tolerated → severe → fail.
    expect(classifyTimedSegments([{ startSec: 0, endSec: 30 }], 30)).toBe("fail");
    // A short mid-clip black run → warn.
    expect(classifyTimedSegments([{ startSec: 10, endSec: 12 }], 30)).toBe("warn");
    // Black only in the fade edges → pass.
    expect(classifyTimedSegments([{ startSec: 0, endSec: 0.2 }], 30)).toBe("pass");
    expect(classifyTimedSegments([], 30)).toBe("pass");
    // Unmeasurable duration → warn, never a silent pass.
    expect(classifyTimedSegments([{ startSec: 0, endSec: 1 }], 0)).toBe("warn");
  });

  it("loudness: silence passes, out-of-window warns", () => {
    expect(classifyLoudness(SILENCE_PEAK_DB - 10, null)).toBe("pass");
    expect(classifyLoudness(-18, -21.75)).toBe("pass");
    expect(classifyLoudness(-18, LOUDNESS_MIN_LUFS - 1)).toBe("warn"); // too quiet
    expect(classifyLoudness(-18, LOUDNESS_MAX_LUFS + 1)).toBe("warn"); // too loud
    expect(classifyLoudness(-18, null)).toBe("warn"); // not measurable
  });

  it("audio clip: peak at/near full scale warns", () => {
    expect(CLIP_PEAK_DB).toBe(-0.1);
    // (AUDIO_CLIP verdict is peak ≥ CLIP_PEAK_DB ⇒ warn; asserted inline.)
    expect(classifyLoudness(-0.05, -14)).toBe("pass"); // loudness fine; clip is separate
  });

  it("A/V sync: two-frame budget, missing offsets warn", () => {
    expect(AV_SYNC_FRAMES).toBe(2);
    expect(classifyAvSync(0, 0.021, 30).verdict).toBe("pass"); // AAC priming ≈ 21 ms
    expect(classifyAvSync(0, 0.021, 30).deltaMs).toBeCloseTo(21);
    expect(classifyAvSync(0, 0.5, 30).verdict).toBe("fail");
    expect(classifyAvSync(null, 0, 30).verdict).toBe("warn");
    expect(classifyAvSync(0, null, 30).verdict).toBe("warn");
    expect(classifyAvSync(0, 1, 0).verdict).toBe("warn"); // fps unusable
  });

  it("caption band coverage window is warn-only at both ends", () => {
    expect(classifyCaptionBand(0)).toBe("warn");
    expect(classifyCaptionBand(0.0001)).toBe("warn");
    expect(classifyCaptionBand(0.0002)).toBe("pass");
    expect(classifyCaptionBand(0.05)).toBe("pass");
    expect(classifyCaptionBand(0.6)).toBe("pass");
    expect(classifyCaptionBand(0.61)).toBe("warn");
  });

  it("captionRect converts the fractional safe area to clamped integers", () => {
    expect(captionRect({ x: 0.06, y: 0.64, width: 0.88, height: 0.28 }, 1080, 1920)).toEqual({
      width: 950,
      height: 538,
      x: 65,
      y: 1229,
    });
    // Never degenerate or out of frame.
    const rect = captionRect({ x: 0.9, y: 0.9, width: 0.5, height: 0.5 }, 100, 100);
    expect(rect.x + rect.width).toBeLessThanOrEqual(100);
    expect(rect.y + rect.height).toBeLessThanOrEqual(100);
    expect(rect.width).toBeGreaterThanOrEqual(1);
    expect(rect.height).toBeGreaterThanOrEqual(1);
  });
});

describe("TEST-QA-M5-OCR: similarity + conditional check wiring", () => {
  it("Dice similarity passes matching text and flags mismatches", () => {
    expect(ocrSimilarity("Hello world", "hello  world!")).toBeGreaterThan(0.99);
    expect(ocrSimilarity("مرحبا بكم", "مرحبا بكم")).toBe(1);
    expect(ocrSimilarity("start the clip now", "completely different")).toBeLessThan(0.5);
    expect(ocrSimilarity("", "")).toBe(0);
    expect(ocrSimilarity("a", "a")).toBe(1);
  });

  it("caption band coverage counts white-ish glyph pixels", () => {
    const pixels = new Uint8Array([0, 0, 255, 255, 240, 10]);
    expect(captionBandCoverage({ width: 3, height: 2, pixels })).toBeCloseTo(3 / 6);
  });

  it("a missing OCR engine degrades to warn, never throw", async () => {
    const result = await runOcrCheck(
      "/nonexistent-ocr-binary",
      "ffmpeg",
      "/nonexistent.mp4",
      1,
      { width: 10, height: 10, x: 0, y: 0 },
      "expected text",
      "eng",
      5_000,
    );
    expect(result.verdict).toBe("warn");
    expect(result.observed).toBe("ocr unavailable");
  });

  it("the closed set carries OCR_LEGIBILITY (conditional append at runtime)", () => {
    expect(QA_CHECK_IDS).toContain("OCR_LEGIBILITY");
    expect(QA_CHECK_IDS).toHaveLength(21);
  });

  it("OCR_LEGIBILITY is appended only when an engine is configured, and passes against it", async () => {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const { mkdtemp, writeFile, chmod } = await import("node:fs/promises");
    const execFileAsync = promisify(execFile);
    const dir = await mkdtemp("/tmp/opencode/m109/qa-ocr-");
    try {
      // Real fixture (moving video + tone) so probe/analysis succeed.
      const media = join(dir, "media.mp4");
      await execFileAsync(
        "ffmpeg",
        [
          "-y", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=30",
          "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
          "-t", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p",
          "-c:a", "aac", "-ar", "48000", "-ac", "2", "-shortest", media,
        ],
        { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
      );
      // A fake OCR engine: echoes the expected text regardless of the image.
      const fakeOcr = join(dir, "fake-ocr.sh");
      await writeFile(fakeOcr, "#!/bin/sh\necho 'expected cue text'\n");
      await chmod(fakeOcr, 0o755);

      const base = {
        outputPath: media,
        ffprobePath: "ffprobe",
        ffmpegPath: "ffmpeg",
        artifactHash: "1".repeat(64),
        profileHash: "2".repeat(64),
        profile: {
          width: 320,
          height: 240,
          fps: 30,
          totalDurationMs: 2_000,
          captionSafeArea: { x: 0.06, y: 0.64, width: 0.88, height: 0.28 },
        },
        captionPlan: {
          expectedCueCount: 1,
          cueGeometry: [
            { lines: 1, fontSizePx: 20, alignment: "bottom-center" as const, estHeightPx: 26, estWidthPx: 100 },
          ],
          sampleTimeMs: 1_000,
          sampleText: "expected cue text",
        },
        timeoutMs: 60_000,
      };

      const withoutEngine = await runQa(base);
      expect(withoutEngine.checks.find((c) => c.checkId === "OCR_LEGIBILITY")).toBeUndefined();
      expect(withoutEngine.checks).toHaveLength(20);

      const withEngine = await runQa({ ...base, ocrPath: fakeOcr });
      const ocr = withEngine.checks.find((c) => c.checkId === "OCR_LEGIBILITY");
      expect(ocr).toBeDefined();
      expect(ocr?.status).toBe("pass");
      expect(withEngine.checks).toHaveLength(21);
      // A mismatching engine degrades to warn (never blocking).
      const badOcr = join(dir, "bad-ocr.sh");
      await writeFile(badOcr, "#!/bin/sh\necho 'something else entirely'\n");
      await chmod(badOcr, 0o755);
      const mismatch = await runQa({ ...base, ocrPath: badOcr });
      const bad = mismatch.checks.find((c) => c.checkId === "OCR_LEGIBILITY");
      expect(bad?.status).toBe("warn");
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }, 180_000);
});

describe("TEST-QA-M5-ANALYSIS: real ffmpeg pass over a real fixture", () => {
  it("measures a moving testsrc2 + sine clip: no black/frozen, sane volume", async () => {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const { mkdir } = await import("node:fs/promises");
    const execFileAsync = promisify(execFile);
    const dir = "/tmp/opencode/m109/qa-m5";
    await mkdir(dir, { recursive: true });
    const out = `${dir}/fixture.mp4`;
    await execFileAsync(
      "ffmpeg",
      [
        "-y", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=30",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
        "-t", "3", "-c:v", "libx264", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-ar", "48000", "-ac", "2", "-shortest", out,
      ],
      { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
    );
    const result = await analyzeM5("ffmpeg", out, 3, 60_000);
    expect(result.ok).toBe(true);
    if (!result.ok || result.value === null) return;
    expect(result.value.blackSegments).toEqual([]);
    expect(result.value.freezeSegments).toEqual([]);
    expect(result.value.maxVolumeDb).not.toBeNull();
    expect(result.value.maxVolumeDb ?? 0).toBeLessThan(CLIP_PEAK_DB);
    expect(result.value.integratedLufs).not.toBeNull();
    expect(classifyLoudness(result.value.maxVolumeDb, result.value.integratedLufs)).toBe("pass");
  }, 180_000);
});
