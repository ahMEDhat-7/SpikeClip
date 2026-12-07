/**
 * TEST-COMPILER-* (M1-06, test plan §4):
 * - ARGV    — golden argv for the v1 profile; argv is a string array
 *             (no shell string); no public `filterComplex` field.
 * - ESCAPE  — escaping of `: , ' \ [ ]`; the ASS path stays inside a
 *             single argv element (§9.3).
 * - PATH    — traversal/invalid ID segments rejected; immutable output
 *             key shape (§9.3, CP-35).
 * - ROUND   — crop aspect `5e-4` BEFORE even rounding (TECH-18); floor
 *             start / ceil end; rendered growth `< 2` frames (TECH-08).
 * - PROFILE — units/pixel format/SAR/colour/audio; `profileHash` golden
 *             vector `a93090…` (Appendix E).
 *
 * Golden argv values are the exact arrays produced by this
 * implementation and reviewed against spec §9.2's representative argv;
 * they are pinned here so any future flag/plan change is a deliberate,
 * test-visible edit (the spec explicitly delegates exact flags to the
 * golden test).
 */
import { createHash } from "node:crypto";
import { canonicalizeDocument } from "../canonicalize";
import { hashDocument, type DigestPort } from "../hash";
import { applyCommands } from "../reducer";
import { PROFILE_REGISTRY, RENDER_PROFILES, computeProfileHash, getPublishedProfile } from "../profiles";
import {
  escapeFilterValue,
  compile,
  quantizeBoundaries,
  type CompileResult,
  type ResolvedAssets,
} from "../compiler";
import { buildOutputKey, type OutputKeySegments } from "../argv";
import { fixtureFour, fixtureOne, fixtureZero, profileV1 } from "../__fixtures__/builders";

const nodeDigest: DigestPort = (utf8) => createHash("sha256").update(utf8).digest();

const profile = RENDER_PROFILES["vertical-1080x1920"][1];

const baseAssets: ResolvedAssets = {
  ffmpegPath: "/usr/bin/ffmpeg",
  ffprobePath: "/usr/bin/ffprobe",
  sourcePath: "/media/source.mp4",
  assFilePath: "",
  fontsDir: "",
  tempDir: "/tmp/job-1",
};

function ok(result: CompileResult): { argv: readonly string[]; plan: readonly unknown[] } {
  if (!result.ok) {
    throw new Error(`compile failed: ${result.code} — ${result.message}`);
  }
  return result;
}

function failure(result: CompileResult): { code: string; message: string } {
  if (result.ok) {
    throw new Error("compile unexpectedly succeeded");
  }
  return { code: result.code, message: result.message };
}

// ── TEST-COMPILER-ARGV ───────────────────────────────────────────────────────

describe("TEST-COMPILER-ARGV", () => {
  const goldenSilent = [
    "/usr/bin/ffmpeg",
    "-nostdin",
    "-hide_banner",
    "-loglevel",
    "error",
    "-progress",
    "pipe:1",
    "-y",
    "-threads",
    "0",
    "-filter_threads",
    "0",
    "-ss",
    "12.000000",
    "-to",
    "42.000000",
    "-i",
    "/media/source.mp4",
    "-f",
    "lavfi",
    "-t",
    "30.000000",
    "-i",
    "anullsrc=channel_layout=stereo:sample_rate=48000",
    "-filter_complex",
    "[0:v]trim=start_frame=0:end_frame=900,setpts=PTS-STARTPTS,crop=608:1080:656:0,scale=1080:1920:force_original_aspect_ratio=increase,setsar=1,crop=1080:1920:0:0[v];[1:a]anull[a]",
    "-map",
    "[v]",
    "-map",
    "[a]",
    "-c:v",
    "libx264",
    "-profile:v",
    "high",
    "-level",
    "4.0",
    "-pix_fmt",
    "yuv420p",
    "-b:v",
    "8000k",
    "-maxrate",
    "8000k",
    "-bufsize",
    "16000k",
    "-g",
    "60",
    "-preset",
    "medium",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-colorspace",
    "bt709",
    "-color_range",
    "tv",
    "-x264-params",
    "colorprim=bt709:transfer=bt709:colormatrix=bt709",
    "-c:a",
    "aac",
    "-profile:a",
    "aac_low",
    "-b:a",
    "128k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-movflags",
    "+faststart",
    "-max_muxing_queue_size",
    "1024",
    "/tmp/job-1/render.mp4",
  ];

  const goldenCaptions = [
    "/usr/bin/ffmpeg",
    "-nostdin",
    "-hide_banner",
    "-loglevel",
    "error",
    "-progress",
    "pipe:1",
    "-y",
    "-threads",
    "0",
    "-filter_threads",
    "0",
    "-ss",
    "12.000000",
    "-to",
    "42.000000",
    "-i",
    "/media/source.mp4",
    "-filter_complex",
    "[0:v]trim=start_frame=0:end_frame=900,setpts=PTS-STARTPTS,crop=608:1080:656:0,scale=1080:1920:force_original_aspect_ratio=increase,setsar=1,crop=1080:1920:0:0,ass=/run/job-2/captions.ass:fontsdir=/app/assets/fonts[v];[0:a]volume=0dB[a]",
    "-map",
    "[v]",
    "-map",
    "[a]",
    "-c:v",
    "libx264",
    "-profile:v",
    "high",
    "-level",
    "4.0",
    "-pix_fmt",
    "yuv420p",
    "-b:v",
    "8000k",
    "-maxrate",
    "8000k",
    "-bufsize",
    "16000k",
    "-g",
    "60",
    "-preset",
    "medium",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-colorspace",
    "bt709",
    "-color_range",
    "tv",
    "-x264-params",
    "colorprim=bt709:transfer=bt709:colormatrix=bt709",
    "-c:a",
    "aac",
    "-profile:a",
    "aac_low",
    "-b:a",
    "128k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-movflags",
    "+faststart",
    "-max_muxing_queue_size",
    "1024",
    "/tmp/job-2/render.mp4",
  ];

  it("golden argv: silent source, no captions (fixture-0)", () => {
    const r = ok(compile(fixtureZero, profile, baseAssets));
    expect(r.argv).toEqual(goldenSilent);
  });

  it("golden argv: source audio + caption burn-in (fixture-1)", () => {
    const r = ok(
      compile(fixtureOne, profile, {
        ...baseAssets,
        assFilePath: "/run/job-2/captions.ass",
        fontsDir: "/app/assets/fonts",
        tempDir: "/tmp/job-2",
      }),
    );
    expect(r.argv).toEqual(goldenCaptions);
  });

  it("golden argv: non-aligned trim floors/ceils and applies -6.5 dB gain (fixture-4)", () => {
    const r = ok(compile(fixtureFour, profile, { ...baseAssets, tempDir: "/tmp/job-4" }));
    const argv = r.argv;
    const at = (flag: string): string => {
      const i = argv.indexOf(flag);
      expect(i).toBeGreaterThanOrEqual(0);
      return argv[i + 1] ?? "";
    };
    expect(at("-ss")).toBe("0.000000");
    expect(at("-to")).toBe("90.000000");
    expect(at("-i")).toBe("/media/source.mp4");
    // fixture-4 has source audio → no lavfi silent input, no `-t` bound.
    expect(argv).not.toContain("lavfi");
    // Crop/trim/volume live INSIDE the single filtergraph argv element.
    expect(argv.some((a) => a.includes("crop=608:1080:120:0"))).toBe(true);
    expect(argv.some((a) => a.includes("trim=start_frame=0:end_frame=2700"))).toBe(true);
    expect(argv.some((a) => a.includes("volume=-6.5dB"))).toBe(true);
    expect(argv[argv.length - 1]).toBe("/tmp/job-4/render.mp4");
  });

  it("result shape: string array only, no shell string, no public filterComplex", () => {
    const result = compile(fixtureZero, profile, baseAssets);
    expect(Object.keys(result).sort()).toEqual(["argv", "ok", "plan"]);
    expect(result).not.toHaveProperty("filterComplex");
    expect(result).not.toHaveProperty("command");
    if (!result.ok) throw new Error("expected success");
    for (const element of result.argv) {
      expect(typeof element).toBe("string");
    }
    // No element may smuggle a joined command (flags + values together).
    expect(result.argv.filter((a) => a.includes("-ss") && a.includes("-to"))).toHaveLength(0);
    expect(result.argv.filter((a) => a.includes("&&") || a.includes("|"))).toHaveLength(0);
    expect(result.argv[0]).toBe("/usr/bin/ffmpeg");
  });

  it("failure shape carries only the closed code and a safe message", () => {
    const f = failure(compile(fixtureZero, profile, { ...baseAssets, sourcePath: "" }));
    expect(Object.keys(f).sort()).toEqual(["code", "message"]);
    expect(f.message).not.toContain("/");
    expect(f.message).not.toContain("source.mp4");
  });

  it("server-side thread policy flows from options (CP-32: never from the document)", () => {
    const r = ok(compile(fixtureZero, profile, baseAssets, { threadPolicy: { threads: 4, filterThreads: 2 } }));
    const threadsAt = r.argv.indexOf("-threads");
    expect(r.argv[threadsAt + 1]).toBe("4");
    expect(r.argv[r.argv.indexOf("-filter_threads") + 1]).toBe("2");
    // The document itself can carry no thread/flag values.
    expect(JSON.stringify(fixtureZero)).not.toContain("threads");
  });
});

// ── TEST-COMPILER-ESCAPE ─────────────────────────────────────────────────────

describe("TEST-COMPILER-ESCAPE", () => {
  it("escapes every filter-special character: : , ' \\ [ ]", () => {
    expect(escapeFilterValue(":,'\\[]")).toBe("\\:\\,\\'\\\\\\[\\]");
    expect(escapeFilterValue("plain/path.ass")).toBe("plain/path.ass");
  });

  it("ASS path and fontsdir are escaped and stay inside ONE argv element", () => {
    const evilAssets: ResolvedAssets = {
      ...baseAssets,
      assFilePath: "/tmp/j'a/b:c,d[e]\\f.ass",
      fontsDir: "/tmp/f'onts:x",
      tempDir: "/tmp/job-e",
    };
    const r = ok(compile(fixtureOne, profile, evilAssets));
    const filterElements = r.argv.filter((a) => a.includes("ass="));
    expect(filterElements).toHaveLength(1);
    const graph = filterElements[0] ?? "";
    expect(graph).toContain(
      "ass=/tmp/j\\'a/b\\:c\\,d\\[e\\]\\\\f.ass:fontsdir=/tmp/f\\'onts\\:x",
    );
    // The graph is exactly one element following -filter_complex.
    const idx = r.argv.indexOf("-filter_complex");
    expect(r.argv[idx + 1]).toBe(graph);
    // The fontsdir value (escaped) appears in exactly one argv element.
    expect(r.argv.filter((a) => a.includes("fontsdir"))).toHaveLength(1);
  });
});

// ── TEST-COMPILER-PATH ───────────────────────────────────────────────────────

describe("TEST-COMPILER-PATH", () => {
  const rev = "4e44255620f4fb54d4d22f744e4b9659543f1e05a0e33ddb8bd983c961296ca2";
  const renderer = "85f49bce194af9e0c5fb6cca9323317ccabe7316fff299a8a0c447368a0ad095";

  it("builds the immutable §9.3 output key from validated segments", () => {
    const r = buildOutputKey({
      projectId: "proj-1",
      clipId: "clip_2",
      revisionHash: rev,
      profileId: "vertical-1080x1920",
      profileVersion: 1,
      rendererVersion: renderer,
    });
    expect(r).toEqual({
      ok: true,
      key: `renders/proj-1/clip_2/${rev}/vertical-1080x1920/1/${renderer}.mp4`,
    });
  });

  const badKeys: ReadonlyArray<[string, Partial<OutputKeySegments>]> = [
    ["projectId traversal", { projectId: "../../etc", clipId: "c1" }],
    ["projectId slash", { projectId: "a/b", clipId: "c1" }],
    ["projectId backslash", { projectId: "a\\b", clipId: "c1" }],
    ["projectId empty", { projectId: "", clipId: "c1" }],
    ["projectId space", { projectId: "a b", clipId: "c1" }],
    ["projectId dot-prefixed", { projectId: ".hidden", clipId: "c1" }],
    ["clipId traversal", { projectId: "p1", clipId: ".." }],
    ["clipId slash", { projectId: "p1", clipId: "c1/../../x" }],
    ["revisionHash uppercase", { projectId: "p1", clipId: "c1", revisionHash: rev.toUpperCase() }],
    ["revisionHash short", { projectId: "p1", clipId: "c1", revisionHash: rev.slice(0, 63) }],
    ["revisionHash traversal", { projectId: "p1", clipId: "c1", revisionHash: "../".padEnd(64, "a") }],
    ["profileId traversal", { projectId: "p1", clipId: "c1", profileId: "../v" }],
    ["profileVersion zero", { projectId: "p1", clipId: "c1", profileVersion: 0 }],
    ["profileVersion negative", { projectId: "p1", clipId: "c1", profileVersion: -1 }],
    ["profileVersion fractional", { projectId: "p1", clipId: "c1", profileVersion: 1.5 }],
    ["rendererVersion bad", { projectId: "p1", clipId: "c1", rendererVersion: "zz".padEnd(64, "0") }],
  ];

  for (const [label, partial] of badKeys) {
    it(`rejects invalid segments: ${label}`, () => {
      const r = buildOutputKey({
        projectId: "p1",
        clipId: "c1",
        revisionHash: rev,
        profileId: "vertical-1080x1920",
        profileVersion: 1,
        rendererVersion: renderer,
        ...partial,
      });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("INTERNAL");
    });
  }
});

// ── TEST-COMPILER-ROUND ──────────────────────────────────────────────────────

describe("TEST-COMPILER-ROUND", () => {
  it("checks crop aspect on the derived pixel rect BEFORE even rounding (TECH-18)", () => {
    // Raw ratio is within 5e-4 (0.562372…); the even-rounded pixel rect
    // (404×720 = 0.561111…) is OUTSIDE 5e-4. A post-rounding check
    // would wrongly reject this document.
    const doc = structuredClone(fixtureZero);
    doc.video.crop = { x: 0, y: 0, width: 0.2109, height: 0.6667 };
    const cropW0 = 0.2109 * 1920;
    const cropH0 = 0.6667 * 1080;
    expect(Math.abs(cropW0 / cropH0 - 1080 / 1920)).toBeLessThanOrEqual(5e-4);
    expect(Math.abs((404 / 720) - (1080 / 1920))).toBeGreaterThan(5e-4);

    const r = ok(compile(doc, profile, baseAssets));
    expect(r.plan).toContainEqual({ kind: "crop", w: 404, h: 720, x: 0, y: 0 });
  });

  it("rejects a derived pixel crop outside the 5e-4 aspect tolerance", () => {
    const doc = structuredClone(fixtureZero);
    doc.video.crop = { x: 0, y: 0, width: 0.3, height: 0.3 };
    const f = failure(compile(doc, profile, baseAssets));
    expect(f.code).toBe("CROP_ASPECT_MISMATCH");
  });

  it("even-rounds and clamps the source crop (fixture-0 geometry)", () => {
    const r = ok(compile(fixtureZero, profile, baseAssets));
    // cropW0 = 0.3164×1920 = 607.488 → nearest even = 608;
    // cropX = round(0.3418×1920) = round(656.256) = 656.
    expect(r.plan).toContainEqual({ kind: "crop", w: 608, h: 1080, x: 656, y: 0 });
    // Fit crop to the exact profile frame.
    expect(r.plan).toContainEqual({ kind: "crop", w: 1080, h: 1920, x: 0, y: 0 });
  });

  it("floors start and ceils end at the profile fps (§3, TECH-08)", () => {
    const doc = structuredClone(fixtureZero);
    doc.video.segments[0] = {
      ...doc.video.segments[0]!,
      sourceStartMs: 12005,
      sourceEndMs: 42015,
      durationMs: 30010,
    };
    const q = quantizeBoundaries(doc.video.segments[0]!, doc.source.durationMs, 30);
    expect(q.startFrame).toBe(360); // floor(12005×30/1000) = floor(360.15)
    expect(q.endFrame).toBe(1261); // ceil(42015×30/1000) = ceil(1260.45)

    const r = ok(compile(doc, profile, baseAssets));
    const ssAt = r.argv.indexOf("-ss");
    expect(r.argv[ssAt + 1]).toBe("12.000000"); // µs-floor of 360/30
    const toAt = r.argv.indexOf("-to");
    expect(r.argv[toAt + 1]).toBe("42.033334"); // µs-ceil of 1261/30
    // The trim bounds live inside the single filtergraph argv element.
    expect(r.argv.some((a) => a.includes("trim=start_frame=0:end_frame=901"))).toBe(true);
  });

  it("rendered duration never shrinks and grows < 2 frames (TECH-08)", () => {
    const fps = 30;
    const doc = structuredClone(fixtureZero);
    doc.video.segments[0] = {
      ...doc.video.segments[0]!,
      sourceStartMs: 12005,
      sourceEndMs: 42015,
      durationMs: 30010,
    };
    const q = quantizeBoundaries(doc.video.segments[0]!, doc.source.durationMs, fps);
    const totalMs = 30010;
    const renderedMs = ((q.endFrame - q.startFrame) * 1000) / fps;
    expect(renderedMs).toBeGreaterThanOrEqual(totalMs);
    expect(renderedMs - totalMs).toBeLessThan(2000 / fps);
  });

  it("clamps endFrame to the source frame count", () => {
    // Defensive: an end beyond the source cannot produce frames past it.
    const q = quantizeBoundaries({ sourceStartMs: 0, sourceEndMs: 3600001 }, 3600000, 30);
    expect(q.sourceFrameCount).toBe(108000);
    expect(q.endFrame).toBe(108000);
    // Aligned end equals the source frame count exactly.
    const aligned = quantizeBoundaries({ sourceStartMs: 0, sourceEndMs: 3600000 }, 3600000, 30);
    expect(aligned.endFrame).toBe(aligned.sourceFrameCount);
  });
});

// ── TEST-COMPILER-PROFILE ────────────────────────────────────────────────────

describe("TEST-COMPILER-PROFILE", () => {
  it("profileHash reproduces the Appendix E golden vector a93090…", async () => {
    const hash = await computeProfileHash(profile, nodeDigest);
    expect(hash).toBe("a93090b81d3ab83ade09067e9eb749916b589e2d57cb61b54248cbe83b560d9a");
    // Same vector through the generic document hash path.
    expect(await hashDocument(profile, nodeDigest)).toBe(hash);
    expect(canonicalizeDocument(profile).byteLength).toBe(692);
  });

  it("registry entry is byte-identical to the spec §8.1 fixture", () => {
    expect(profile).toEqual(profileV1);
  });

  it("PROFILE_REGISTRY satisfies the reducer view (H-07)", () => {
    expect(PROFILE_REGISTRY.get("vertical-1080x1920")).toEqual({
      id: "vertical-1080x1920",
      version: 1,
      width: 1080,
      height: 1920,
      maxDurationMs: 90000,
    });
    expect(PROFILE_REGISTRY.get("does-not-exist")).toBeNull();
    expect(getPublishedProfile("vertical-1080x1920", 1)).toEqual(profile);
    expect(getPublishedProfile("vertical-1080x1920", 2)).toBeNull();

    const applied = applyCommands(
      fixtureZero,
      [{ type: "SetOutputProfile", profileId: "vertical-1080x1920" }],
      { profiles: PROFILE_REGISTRY },
    );
    expect(applied.ok).toBe(true);
    if (applied.ok) {
      expect([...canonicalizeDocument(applied.value)]).toEqual([...canonicalizeDocument(fixtureZero)]);
    }

    const rejected = applyCommands(
      fixtureZero,
      [{ type: "SetOutputProfile", profileId: "does-not-exist" }],
      { profiles: PROFILE_REGISTRY },
    );
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.error.code).toBe("INVALID_COMMAND");
  });

  it("argv carries profile units, pixel format, SAR, colour and audio settings", () => {
    const r = ok(compile(fixtureZero, profile, baseAssets));
    const argv = r.argv;
    const at = (flag: string): string => {
      const i = argv.indexOf(flag);
      expect(i).toBeGreaterThanOrEqual(0);
      return argv[i + 1] ?? "";
    };
    expect(at("-pix_fmt")).toBe("yuv420p");
    expect(at("-level")).toBe("4.0");
    expect(at("-profile:v")).toBe("high");
    expect(at("-b:v")).toBe("8000k");
    expect(at("-maxrate")).toBe("8000k");
    expect(at("-bufsize")).toBe("16000k");
    expect(at("-g")).toBe("60");
    expect(at("-preset")).toBe("medium");
    expect(at("-color_primaries")).toBe("bt709");
    expect(at("-color_trc")).toBe("bt709");
    expect(at("-colorspace")).toBe("bt709");
    expect(at("-color_range")).toBe("tv");
    expect(at("-c:a")).toBe("aac");
    expect(at("-profile:a")).toBe("aac_low");
    expect(at("-b:a")).toBe("128k");
    expect(at("-ar")).toBe("48000");
    expect(at("-ac")).toBe("2");
    expect(at("-movflags")).toBe("+faststart");
    // SAR from the profile (1:1 → setsar=1) inside the filtergraph.
    const graph = argv[argv.indexOf("-filter_complex") + 1] ?? "";
    expect(graph).toContain("setsar=1");
  });

  it("PROFILE_MISMATCH when the document targets another profile", () => {
    const wrongId = structuredClone(fixtureZero);
    wrongId.output = { profileId: "horizontal-1920x1080", profileVersion: 1 };
    expect(failure(compile(wrongId, profile, baseAssets)).code).toBe("PROFILE_MISMATCH");

    const wrongVersion = structuredClone(fixtureZero);
    wrongVersion.output = { profileId: "vertical-1080x1920", profileVersion: 2 };
    expect(failure(compile(wrongVersion, profile, baseAssets)).code).toBe("PROFILE_MISMATCH");
  });

  it("UNSUPPORTED_FEATURE for composition paths absent in M1", () => {
    const rotated = structuredClone(fixtureZero);
    rotated.source.rotation = 90;
    expect(failure(compile(rotated, profile, baseAssets)).code).toBe("UNSUPPORTED_FEATURE");

    const multiSegment = structuredClone(fixtureZero);
    multiSegment.video.segments = [
      ...multiSegment.video.segments,
      { ...multiSegment.video.segments[0]!, id: "seg-2", timelineStartMs: 0 },
    ];
    expect(failure(compile(multiSegment, profile, baseAssets)).code).toBe("UNSUPPORTED_FEATURE");
  });

  it("ASSET_MISSING when a required server-resolved asset path is empty", () => {
    expect(failure(compile(fixtureZero, profile, { ...baseAssets, ffmpegPath: "" })).code).toBe(
      "ASSET_MISSING",
    );
    expect(failure(compile(fixtureZero, profile, { ...baseAssets, sourcePath: "" })).code).toBe(
      "ASSET_MISSING",
    );
    expect(
      failure(
        compile(fixtureOne, profile, { ...baseAssets, assFilePath: "", fontsDir: "/app/assets/fonts" }),
      ).code,
    ).toBe("ASSET_MISSING");
    expect(
      failure(compile(fixtureOne, profile, { ...baseAssets, assFilePath: "/run/c.ass", fontsDir: "" })).code,
    ).toBe("ASSET_MISSING");
    // No captions ⇒ no ASS/font assets required.
    expect(failure(compile(fixtureZero, profile, { ...baseAssets, tempDir: "" })).code).toBe("INTERNAL");
  });
});
