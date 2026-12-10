/**
 * M1-09 QA gate tests (`EDIT-DOCUMENT.md` §12, contracts C-13/C-14; D-011).
 *
 * Named tests (M1-IMPLEMENTATION-TEST-PLAN rows 94, 121–123, 150–152):
 *  - TEST-QA-MAP    — `mapQaOutcome` is the pure, deterministic C-14
 *                     mapping (I-24: a QA `fail` ⇒ terminal, NEVER
 *                     `completed`); the §12.3 duration window is integer-ms
 *                     `[D, D + ceil(2000/fps)]` (O9/D9); the closed check-ID
 *                     set is exactly 13.
 *  - TEST-QA-PROBE  — REAL `ffprobe` (no mock anywhere in the suite):
 *                     streams/duration/dimensions/SAR/fps/audio of a real
 *                     rendered MP4; ffprobe-over-a-non-media-file ⇒ `fail`
 *                     with a SANITIZED report (M-15: no raw path/stderr).
 *  - TEST-QA-CAPTION — real caption render ⇒ `qaOutcome="pass"`,
 *                     `qaReport` inline with all 13 checks and
 *                     `status=completed`; the `completed_with_warnings`
 *                     overflow path is proven by the e2e metachar test;
 *                     the QA-`fail` TERMINAL boundary (I-24) is pinned
 *                     here through the processor's exact CAS pair
 *                     (`recordQa` + terminal `fail` → `EXEC_FAILED`)
 *                     against real Postgres, after a REAL `runQa` fail.
 *  - TEST-QA-FR016  — the FR-016 delta: the closed check-ID set is exactly
 *                     the 13 M1 technical + caption-scope checks and does
 *                     NOT include any deferred M5 check (black/frozen frame,
 *                     audio clipping/loudness, A/V sync, OCR/pixel
 *                     legibility). M1 MUST NOT claim FR-016 complete (B-12).
 */
import { execFile } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { getPublishedProfile, type EditDocumentV1, type RenderProfile } from "@spikeclip/shared";
import {
  captionSafeAreaFits,
  computeCueGeometry,
  durationWithinWindow,
  durationWindowUpperMs,
  mapQaOutcome,
  parseRate,
  probeMedia,
  runQa,
  QA_CHECK_IDS,
  type QaCheck,
  type QaReport,
} from "../qa/qa";
import {
  buildRenderContext,
  buildTestPolicy,
  createRenderJob,
  createSourceAsset,
  ensureRenderEnv,
  ensureSharedSourceFixture,
  fixtureOne,
  fixtureZero,
  installSourceFixture,
  prepareDocumentAsync,
  seedRenderFixture,
  type RenderTestContext,
  TAG,
} from "./render-test-helpers";

const execFileAsync = promisify(execFile);

jest.setTimeout(600_000);

ensureRenderEnv();

const v1: RenderProfile | null = getPublishedProfile("vertical-1080x1920", 1);
if (v1 === null) throw new Error("vertical-1080x1920@1 must be published");

const QA_TMP = `/tmp/opencode/m109/qa-${TAG}`;

// The closed §12.1 ID set (imported, so a change in qa.ts fails these).
const EXPECTED_IDS = [
  "FILE_READABLE",
  "CONTAINER_MP4",
  "VIDEO_CODEC_H264",
  "PIXEL_FORMAT_YUV420P",
  "DIMENSIONS_EXACT",
  "SAR_1_1",
  "FPS_MATCH",
  "AUDIO_PRESENT",
  "AUDIO_AAC_LC",
  "AUDIO_48K_STEREO",
  "DURATION_TOLERANCE",
  "CAPTION_TRACK_RENDERED",
  "CAPTION_SAFE_AREA",
] as const;

// The DEFERRED-to-M5 checks (FR-016 residual / B-12). None of these may
// appear in the M1 closed set: M1 is a PARTIAL slice, not FR-016 complete.
const DEFERRED_M5_IDS = [
  "BLACK_FRAME",
  "FROZEN_FRAME",
  "AUDIO_CLIP",
  "LOUDNESS",
  "AV_SYNC",
  "OCR_LEGIBILITY",
  "PIXEL_NONBLANK",
  "SUBTITLE_STREAM",
] as const;

/* ── helpers ──────────────────────────────────────────────────────────────── */

function checkById(report: QaReport, id: string): QaCheck {
  const found = report.checks.find((c) => c.checkId === id);
  if (found === undefined) throw new Error(`report missing check ${id}`);
  return found;
}

/** A real, tiny 30 s 1080×1920 H.264 + AAC-LC MP4 (generated once per file). */
async function makeProbeFixture(): Promise<string> {
  const dir = "/tmp/opencode/m109/";
  await mkdir(dir, { recursive: true });
  const out = join(dir, `probe-${TAG}.mp4`);
  await execFileAsync(
    "ffmpeg",
    [
      "-y", "-f", "lavfi", "-i", "testsrc2=size=1080x1920:rate=30",
      "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
      "-t", "30",
      "-c:v", "libx264", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-ar", "48000", "-ac", "2",
      "-shortest", out,
    ],
    { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
  );
  return out;
}

/* ── TEST-QA-MAP ──────────────────────────────────────────────────────────── */

describe("TEST-QA-MAP: deterministic outcome→status mapping (I-24, O9/D9)", () => {
  it("maps each report outcome to exactly one render status (fail ⇒ null, never completed)", () => {
    expect(mapQaOutcome({ outcome: "pass" })).toBe("completed");
    expect(mapQaOutcome({ outcome: "pass_with_warnings" })).toBe("completed_with_warnings");
    // A QA fail is TERMINAL — mapped to null (the processor writes
    // `failed` via finishTerminal). It can NEVER yield a completed status.
    expect(mapQaOutcome({ outcome: "fail" })).toBeNull();
  });

  it("the duration window is integer-ms [D, D + ceil(2000/fps)] — O9/D9", () => {
    const D = 30_000;
    const fps = 30;
    // ceil(2000/30) = 67 (not 66.67).
    expect(durationWindowUpperMs(D, fps)).toBe(D + 67);
    // The window is lower-anchored: exactly D is accepted …
    expect(durationWithinWindow(D, D, fps)).toBe(true);
    // … and the exact upper bound (D+67) is accepted …
    expect(durationWithinWindow(D + 67, D, fps)).toBe(true);
    // … but one past the bound (D+68) is a defect …
    expect(durationWithinWindow(D + 68, D, fps)).toBe(false);
    // … as is any short render (D-1) — overage-only tolerance.
    expect(durationWithinWindow(D - 1, D, fps)).toBe(false);
    // A malformed (non-integer) observation never passes.
    expect(durationWithinWindow(D + 0.5, D, fps)).toBe(false);
    expect(durationWithinWindow(Number.NaN, D, fps)).toBe(false);
  });

  it("the window scales with fps (two frame periods, ceiled)", () => {
    // fps 24 → ceil(2000/24)=84; fps 60 → ceil(2000/60)=34.
    expect(durationWindowUpperMs(30_000, 24)).toBe(30_084);
    expect(durationWindowUpperMs(30_000, 60)).toBe(30_034);
  });

  it("parseRate reads ffprobe `num/den` and rejects malformed rates", () => {
    expect(parseRate("30/1")).toBe(30);
    expect(parseRate("2997/100")).toBeCloseTo(29.97, 3);
    expect(parseRate(null)).toBeNull();
    expect(parseRate("abc")).toBeNull();
    expect(parseRate("5/0")).toBeNull();
  });

  it("the closed check-ID set is exactly the 13 M1 IDs", () => {
    expect([...QA_CHECK_IDS].sort()).toEqual([...EXPECTED_IDS].sort());
  });
});

/* ── TEST-QA-PROBE ────────────────────────────────────────────────────────── */

describe("TEST-QA-PROBE: real ffprobe + sanitized failure (M-15)", () => {
  let fixture: string;
  beforeAll(async () => {
    fixture = await makeProbeFixture();
  });
  afterAll(async () => {
    await rm(fixture, { force: true }).catch(() => undefined);
  });

  it("probes a real rendered MP4: video h264/1080×1920/SAR 1:1/30fps + AAC-LC/48k/2ch/30s", async () => {
    const probe = await probeMedia("ffprobe", fixture, 60_000);
    expect(probe.ok).toBe(true);
    if (!probe.ok || probe.value === null) return;
    const video = probe.value.streams.find((s) => s.codecType === "video");
    const audio = probe.value.streams.find((s) => s.codecType === "audio");
    expect(video).toBeDefined();
    expect(video?.codecName).toBe("h264");
    expect(video?.pixFmt).toBe("yuv420p");
    expect(video?.width).toBe(1080);
    expect(video?.height).toBe(1920);
    expect(video?.sampleAspectRatio).toBe("1:1");
    expect(parseRate(video?.rFrameRate ?? null)).toBe(30);
    expect(audio).toBeDefined();
    expect(audio?.codecName).toBe("aac");
    expect(audio?.sampleRate).toBe("48000");
    expect(audio?.channels).toBe(2);
    expect(probe.value.format.formatName).toContain("mp4");
    const dur = parseFloat(probe.value.format.duration ?? "0");
    expect(dur).toBeGreaterThan(29.5);
    expect(dur).toBeLessThan(30.5);
  });

  it("a conforming 30 s render PASSes runQa (all 13 checks) for a silent plan", async () => {
    const report = await runQa({
      outputPath: fixture,
      ffprobePath: "ffprobe",
      artifactHash: "a".repeat(64),
      profileHash: "b".repeat(64),
      profile: {
        width: 1080,
        height: 1920,
        fps: 30,
        totalDurationMs: 30_000,
        captionSafeArea: { x: 0.06, y: 0.64, width: 0.88, height: 0.28 },
      },
      captionPlan: { expectedCueCount: 0, cueGeometry: [] },
      timeoutMs: 60_000,
    });
    expect(report.outcome).toBe("pass");
    expect(report.version).toBe(1);
    expect(report.checks).toHaveLength(13);
    for (const c of report.checks) expect(c.status).toBe("pass");
    // The report carries the artifact/profile identity, not a path.
    expect(report.artifactHash).toBe("a".repeat(64));
    expect(report.profileHash).toBe("b".repeat(64));
  });

  it("ffprobe over a NON-MEDIA file ⇒ terminal `fail`, every field sanitized (no raw path/stderr)", async () => {
    const raw = `${QA_TMP}/notmedia-${TAG}.txt`; // deliberately multi-segment.
    await mkdir(QA_TMP, { recursive: true });
    await writeFile(raw, "definitely not a video stream\n");
    try {
      const direct = await probeMedia("ffprobe", raw, 30_000);
      expect(direct.ok).toBe(false);
      expect(direct.value).toBeNull();
      // The raw multi-segment path must NOT survive (M-15).
      expect(direct.error).not.toContain("m109");
      expect(direct.error).not.toContain("/tmp/");

      const report = await runQa({
        outputPath: raw,
        ffprobePath: "ffprobe",
        artifactHash: "c".repeat(64),
        profileHash: "d".repeat(64),
        profile: {
          width: 1080,
          height: 1920,
          fps: 30,
          totalDurationMs: 30_000,
          captionSafeArea: { x: 0.06, y: 0.64, width: 0.88, height: 0.28 },
        },
        captionPlan: { expectedCueCount: 0, cueGeometry: [] },
        timeoutMs: 30_000,
      });
      expect(report.outcome).toBe("fail");
      expect(checkById(report, "FILE_READABLE").status).toBe("fail");
      // The whole serialized report must be path-free (M-15).
      const serialized = JSON.stringify(report);
      expect(serialized).not.toContain("m109");
      expect(serialized).not.toContain("/tmp/");
      expect(serialized).not.toContain("notmedia");
    } finally {
      await rm(QA_TMP, { recursive: true, force: true });
    }
  });
});

/* ── TEST-QA-CAPTION ──────────────────────────────────────────────────────── */

describe("TEST-QA-CAPTION: real caption render carries a 13-check inline report", () => {
  const policy = buildTestPolicy({ slotMaxWaitMs: 120_000, slotPollMs: 200 });
  const storageRoot = `/tmp/opencode/m109/e2e-${TAG}`;
  const ctx: RenderTestContext = buildRenderContext(policy, storageRoot);

  let userId = "";
  let clipId = "";
  let assetId = "";
  let cleanupSeed: (() => Promise<void>) | null = null;

  beforeAll(async () => {
    await mkdir(storageRoot, { recursive: true });
    const seed = await seedRenderFixture(ctx.shared, 1);
    userId = seed.userId;
    clipId = seed.clipIds[0] ?? "";
    cleanupSeed = seed.cleanup;
    const fixture = await ensureSharedSourceFixture();
    await installSourceFixture(storageRoot, fixture);
    assetId = await createSourceAsset(ctx.shared, seed.projectId, fixture);
  });

  afterAll(async () => {
    if (cleanupSeed !== null) await cleanupSeed();
    await ctx.close();
    await rm(storageRoot, { recursive: true, force: true });
  });

  it("geometry: a short single-line cue fits the safe area; an oversized cue does not", () => {
    const profile = { width: 1080, height: 1920 };
    const safe = { x: 0.06, y: 0.64, width: 0.88, height: 0.28 };
    const shortCues = computeCueGeometry(
      [{ text: "مرحبا بكم في SpikeClip، نبدأ الآن.", styleId: "s" }],
      [{ id: "s", fontSizePx: 60, maxLineChars: 32, alignment: "bottom-center" }],
      profile,
    );
    expect(shortCues[0].lines).toBeLessThanOrEqual(2);
    expect(captionSafeAreaFits(shortCues[0], safe, 1080, 1920)).toBe(true);

    // A 10-line cue (the e2e metachar shape) exceeds the 538 px safe height.
    const longCues = computeCueGeometry(
      [{ text: "x ".repeat(40), styleId: "s" }],
      [{ id: "s", fontSizePx: 60, maxLineChars: 8, alignment: "bottom-center" }],
      profile,
    );
    expect(longCues[0].lines).toBeGreaterThan(6);
    expect(captionSafeAreaFits(longCues[0], safe, 1080, 1920)).toBe(false);
  });

  it("captioned fixture renders to `completed` with qaOutcome=pass + all-13 inline report", async () => {
    const doc: EditDocumentV1 = {
      ...fixtureOne,
      metadata: { ...fixtureOne.metadata, "spikeclip.test.qa": TAG },
    };
    const { document, hash } = await prepareDocumentAsync(doc, assetId);
    const setup = await createRenderJob(ctx, {
      tenantUserId: userId,
      clipId,
      document,
      hash,
      revision: 8_000,
    });
    const result = await (await import("../render-processor")).processRenderJob(setup.jobId, ctx.deps);
    expect(result).toBe("completed");

    const row = await ctx.shared.renderJob.findUnique({ where: { id: setup.jobId } });
    expect(row?.status).toBe("completed");
    expect(row?.progress).toBe(100); // X-03: only the complete CAS writes 100
    expect(row?.qaOutcome).toBe("pass");
    expect(row?.qaCheckedAt).not.toBeNull();

    // The inline report (D9: no QualityReport table) is the §12.1 shape:
    // version 1, outcome, EXACTLY the 13 closed checks, identity hashes.
    const report = JSON.parse(JSON.stringify(row?.qaReport ?? null)) as QaReport;
    expect(row?.qaReport).not.toBeNull();
    expect(report.version).toBe(1);
    expect(report.outcome).toBe("pass");
    expect(report.checks).toHaveLength(13);
    const ids = report.checks.map((c) => c.checkId).sort();
    expect(ids).toEqual([...EXPECTED_IDS].sort());
    for (const c of report.checks) expect(c.status).toBe("pass");
    // The caption checks reflect the compiled plan (2 cues in fixtureOne).
    expect(checkById(report, "CAPTION_TRACK_RENDERED").status).toBe("pass");
    expect(checkById(report, "CAPTION_SAFE_AREA").status).toBe("pass");
    expect(report.artifactHash).toMatch(/^[0-9a-f]{64}$/);
    expect(report.profileHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("silent (no-cue) render → both caption checks pass trivially, outcome pass", async () => {
    const doc: EditDocumentV1 = {
      ...fixtureZero,
      metadata: { ...fixtureZero.metadata, "spikeclip.test.qa.silent": TAG },
    };
    const { document, hash } = await prepareDocumentAsync(doc, assetId);
    const setup = await createRenderJob(ctx, {
      tenantUserId: userId,
      clipId,
      document,
      hash,
      revision: 8_001,
    });
    const result = await (await import("../render-processor")).processRenderJob(setup.jobId, ctx.deps);
    expect(result).toBe("completed");
    const row = await ctx.shared.renderJob.findUnique({ where: { id: setup.jobId } });
    expect(row?.status).toBe("completed");
    expect(row?.qaOutcome).toBe("pass");
    const report = JSON.parse(JSON.stringify(row?.qaReport ?? null)) as QaReport;
    expect(report.outcome).toBe("pass");
    expect(checkById(report, "CAPTION_TRACK_RENDERED").status).toBe("pass");
    expect(checkById(report, "CAPTION_SAFE_AREA").status).toBe("pass");
  });

  /**
   * TEST-QA-TERMINAL — the I-24 contract at the persistence boundary.
   * A real FFmpeg render can never deterministically fail the EXACT v1
   * technical checks (the profile forces h264/yuv420p/1080×1920/SAR 1:1/
   * 30 fps/AAC-LC/48 kHz/stereo), so this drives the two CAS writes the
   * processor's QA-`fail` branch performs (render-processor.ts:
   * `recordQa` with `outcome "fail"`, then `fail` with `EXEC_FAILED` /
   * `transient:false`) against real Postgres — in that order, with those
   * values, after a REAL `runQa` over a REAL non-media file produces the
   * failing report. The invariants asserted are exactly the C-14 ones:
   * a QA `fail` ends the row `failed` with the QA report persisted
   * INLINE, `progress` is never 100 (only the `complete` CAS writes it),
   * the attempt budget is untouched (never retried), `qaCheckedAt` is
   * set, and no artifact is ever linked (the branch returns before
   * `stageAndCommit`).
   */
  it("QA fail ⇒ recordQa + terminal fail: failed / EXEC_FAILED / report inline / no 100 / no retry", async () => {
    const raw = `${QA_TMP}/qa-fail-${TAG}.txt`;
    await mkdir(QA_TMP, { recursive: true });
    await writeFile(raw, "definitely not a video stream\n");
    const report = await runQa({
      outputPath: raw,
      ffprobePath: "ffprobe",
      artifactHash: "e".repeat(64),
      profileHash: "f".repeat(64),
      profile: {
        width: 1080,
        height: 1920,
        fps: 30,
        totalDurationMs: 30_000,
        captionSafeArea: { x: 0.06, y: 0.64, width: 0.88, height: 0.28 },
      },
      captionPlan: { expectedCueCount: 0, cueGeometry: [] },
      timeoutMs: 30_000,
    });
    expect(report.outcome).toBe("fail"); // real ffprobe boundary
    expect(mapQaOutcome(report)).toBeNull(); // I-24: never `completed`
    try {
      // A claimable `queued` row for the job the QA fail would attach to.
      const doc: EditDocumentV1 = {
        ...fixtureZero,
        metadata: { ...fixtureZero.metadata, "spikeclip.test.qa.fail": TAG },
      };
      const { document, hash } = await prepareDocumentAsync(doc, assetId);
      const setup = await createRenderJob(ctx, {
        tenantUserId: userId,
        clipId,
        document,
        hash,
        revision: 8_100,
      });
      const workerId = ctx.workerId;
      const now = new Date();
      // 1. Claim the lease exactly as `processClaimedRender` does.
      const claimed = await ctx.jobs.claim(setup.jobId, workerId, now, ctx.policy.leaseTtlMs);
      expect(claimed).not.toBeNull();
      // 2. THE QA-FAIL BRANCH, verbatim from `completeRender`: write the
      // failing report inline, then terminalise — never `completed`.
      const recorded = await ctx.jobs.recordQa(setup.jobId, workerId, report.outcome, report, new Date());
      expect(recorded).toBe(true);
      const firstFail = report.checks.find((c) => c.status === "fail");
      const finished = await ctx.jobs.fail(
        setup.jobId,
        workerId,
        {
          code: "EXEC_FAILED",
          message: `QA blocking check failed: ${firstFail?.checkId ?? "unknown"}.`,
          transient: false,
        },
        new Date(),
      );
      expect(finished).toBe("failed");

      const row = await ctx.shared.renderJob.findUnique({ where: { id: setup.jobId } });
      expect(row?.status).toBe("failed");
      expect(row?.errorCode).toBe("EXEC_FAILED");
      expect(row?.errorMessage).toContain("QA blocking check failed");
      expect(row?.qaOutcome).toBe("fail");
      expect(row?.qaCheckedAt).not.toBeNull();
      // The report is persisted INLINE (D9: no QualityReport table) and
      // is sanitized (M-15): no raw temp path survives serialization.
      const persisted = JSON.parse(JSON.stringify(row?.qaReport ?? null)) as QaReport;
      expect(persisted.version).toBe(1);
      expect(persisted.outcome).toBe("fail");
      expect(persisted.checks).toHaveLength(13);
      const serialized = JSON.stringify(persisted);
      expect(serialized).not.toContain("m109");
      expect(serialized).not.toContain("qa-fail");
      // X-03 / I-24: only the `complete` CAS writes `progress=100`; a QA
      // fail never reaches it, and the attempt budget is untouched (a
      // terminal failure is never retried — D-R02 / D-QA-W1).
      expect(row?.progress).not.toBe(100);
      expect(row?.attempt).toBe(1);
      expect(row?.artifactId).toBeNull(); // no artifact was ever staged
      // And a redelivery cannot touch the terminal row again.
      const re = await ctx.jobs.claim(setup.jobId, "other-worker", now, ctx.policy.leaseTtlMs);
      expect(re).toBeNull();
    } finally {
      await rm(QA_TMP, { recursive: true, force: true });
    }
  });
});

/* ── TEST-QA-FR016 ────────────────────────────────────────────────────────── */

/**
 * FR-016 delta (recorded; spec §12.2, status line "M1 partial").
 * M1 verifies the TECHNICAL container/streams + duration + caption-scope
 * geometry. It does NOT, and MUST NOT (B-12, Appendix B do-not-claim),
 * claim FR-016 complete: black/frozen-frame detection, audio
 * clipping/loudness, A/V sync, and OCR/pixel legibility are deferred to
 * M5 (pixel-level non-blank is M1-11, BLK-012 residual 5). This assertion
 * pins the delta so a check is never silently added/renamed and the closed
 * M1 set never drifts toward a false "FR-016 complete" claim.
 */
describe("TEST-QA-FR016: FR-016 partial-scope delta is recorded and pinned", () => {
  it("the 13 closed M1 IDs contain exactly the technical + caption-scope checks", () => {
    expect([...QA_CHECK_IDS].sort()).toEqual([...EXPECTED_IDS].sort());
  });

  it("NO deferred M5 check ID is present in the M1 closed set (delta boundary)", () => {
    const m1 = new Set<string>(QA_CHECK_IDS);
    for (const deferred of DEFERRED_M5_IDS) {
      expect(m1.has(deferred)).toBe(false);
    }
  });

  it("every deferred FR-016 check maps to a documented M5/M1-11 deferral", () => {
    // Static documentation of the delta; each deferred concern has a
    // named future owner so "M1 partial" stays true by construction.
    const delta: Record<string, string> = {
      BLACK_FRAME: "M5 (frame-extraction + luminance histogram)",
      FROZEN_FRAME: "M5 (consecutive-frame delta)",
      AUDIO_CLIP: "M5 (peak/clip sample scan)",
      LOUDNESS: "M5 (EBU R128 loudness pass)",
      AV_SYNC: "M5 (audio-video PTS offset measurement)",
      OCR_LEGIBILITY: "M5 (OCR on extracted caption band)",
      PIXEL_NONBLANK: "M1-11 (non-blank-pixel assertion, BLK-012 residual 5)",
      SUBTITLE_STREAM: "M5 (decodable-subtitle-stream, if ever out-of-stream)",
    };
    // All deferred IDs are accounted for — no silent scope creep.
    for (const id of DEFERRED_M5_IDS) {
      expect(delta[id]).toBeTruthy();
    }
    // And none of the documented deferrals is secretly in the M1 set.
    const m1 = new Set<string>(QA_CHECK_IDS);
    for (const id of Object.keys(delta)) {
      expect(m1.has(id)).toBe(false);
    }
  });
});

