/**
 * M1-08 evidence capture (not part of the test suite — run manually):
 *   1. FFmpeg execution evidence (real probe + version facts)
 *   2. Font availability evidence (verifyBundledFonts over bundled O10 fonts)
 *   3. Host rendererVersion vs TECH-05 image facts parity note
 *
 * Usage: ./node_modules/.bin/ts-node src/infrastructure/render/capture-evidence.ts
 * Writes JSON to /tmp/opencode/m108/evidence/render-evidence.json
 */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { compile, getPublishedProfile, writeAss, type EditDocumentV1 } from "@spikeclip/shared";
import { defaultFontsDir } from "./render-config";
import { executeRender } from "./render-executor.service";
import { getRendererVersion, verifyBundledFonts } from "./renderer-fingerprint";

const execFileAsync = promisify(execFile);

// Test-support deep import (same pattern as render-test-helpers.ts): the
// golden fixtures are not part of the shared package's public entry.
import { fixtureOne } from "../../../../../packages/shared/src/edit-document/__fixtures__/builders";

interface Facts {
  readonly ffmpegVersion?: string;
  readonly rendererVersion?: string;
  readonly [k: string]: unknown;
}

/** TECH-05 recorded values (raw facts.json was a /tmp capture, since cleaned). */
const IMAGE_FACTS: Facts = {
  rendererVersion: "85f49bce194af9e0c5fb6cca9323317ccabe7316fff299a8a0c447368a0ad095",
  ffmpegVersion: "9.1 (apk, spikeclip-base:ci)",
};

async function main(): Promise<void> {
  process.env.CONTAINER_IMAGE_DIGEST ??=
    "sha256:" + createHash("sha256").update("spikeclip-evidence-capture").digest("hex");

  const evidence: Record<string, unknown> = { capturedAt: new Date().toISOString() };

  // 1. FFmpeg execution: the real probe runs the real binary.
  const rendererVersion = await getRendererVersion("ffmpeg");
  const { stdout: ffmpegVersion } = await execFileAsync("ffmpeg", ["-version"], {
    timeout: 30_000,
  });
  evidence.ffmpegExecution = {
    rendererVersion,
    ffmpegVersionFirstLine: ffmpegVersion.split("\n")[0] ?? "",
    note: "getRendererVersion executes ffmpeg -version/-filters and ldd/dpkg on the host binary",
  };

  // 2. Font availability: bundled O10 fonts verify against the registry.
  const fontsDir = defaultFontsDir();
  await verifyBundledFonts(fontsDir);
  const manifest = JSON.parse(await readFile(`${fontsDir}/manifest.json`, "utf8")) as Record<
    string,
    unknown
  >;
  evidence.fontAvailability = {
    fontsDir,
    verify: "verifyBundledFonts passed (family + hash match registry, D-009/D-004)",
    manifestKeys: Object.keys(manifest),
  };

  // 3. Parity note: host probe vs TECH-05 image facts (different by design).
  //    The raw facts.json lived in /tmp and is gone; the authoritative
  //    values are recorded in the gate register (TECH-05 row).
  evidence.rendererParity = {
    hostRendererVersion: rendererVersion,
    imageRendererVersion: IMAGE_FACTS.rendererVersion,
    imageFfmpegVersion: IMAGE_FACTS.ffmpegVersion,
    note:
      "Host and image ffmpeg builds differ (image: apk ffmpeg 9.1 in " +
      "spikeclip-base:ci), so their §8.2 facts — and therefore " +
      "rendererVersion — legitimately differ. §8.2 parity is " +
      "per-environment: each job's stored rendererVersion is compared " +
      "against the probe of the environment that RUNS it, with the labeled " +
      "CONTAINER_IMAGE_DIGEST (D-R05) making each environment's identity explicit.",
  };

  // 4. Real render execution through the approved path: shared compile()
  //    → execFile argv → executeRender, with the golden Arabic caption
  //    fixture (fonts verified above). The output is preserved for
  //    ffprobe inspection.
  const evidenceRoot = "/tmp/opencode/m108/evidence";
  const workDir = await mkdtemp(join(tmpdir(), "m108-evidence-render-"));
  const outputPath = join(workDir, "render.mp4");
  try {
    const profile = getPublishedProfile(fixtureOne.output.profileId, fixtureOne.output.profileVersion);
    if (profile === null) throw new Error("published profile missing");
    const assFilePath = join(workDir, "captions.ass");
    await writeFile(assFilePath, writeAss(fixtureOne.captions.cues, fixtureOne.captions.styles, profile), "utf8");
    const sourcePath = "/tmp/opencode/m108/assets/source/source-v1.mp4";
    const doc: EditDocumentV1 = fixtureOne;
    const compiled = compile(doc, profile, {
      ffmpegPath: "ffmpeg",
      ffprobePath: "ffprobe",
      sourcePath,
      assFilePath,
      fontsDir: defaultFontsDir(),
      tempDir: workDir,
    });
    if (!compiled.ok) throw new Error(`compile failed: ${compiled.code}`);
    const progressSamples: number[] = [];
    const outcome = await executeRender({
      argv: compiled.argv,
      outputPath,
      totalDurationMs: 30_000,
      timeoutMs: 300_000,
      sigtermGraceMs: 5_000,
      pollMs: 100,
      hooks: {
        shouldAbort: () => "none",
        onProgress: (pct) => {
          if (progressSamples[progressSamples.length - 1] !== pct) progressSamples.push(pct);
        },
      },
    });
    const { stdout: probe } = await execFileAsync(
      "ffprobe",
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", outputPath],
      { timeout: 60_000 },
    );
    evidence.renderExecution = {
      outcome,
      argvExecutable: compiled.argv[0],
      argvLength: compiled.argv.length,
      // Golden argv is evidence, not a secret: record it verbatim.
      argv: [...compiled.argv],
      progressSamples,
      ffprobe: JSON.parse(probe) as unknown,
      outputPathPreserved: outputPath,
    };
  } finally {
    // Keep the rendered file for inspection; drop only the ASS sidecar.
    await rm(join(workDir, "captions.ass"), { force: true }).catch(() => undefined);
  }

  await mkdir(evidenceRoot, { recursive: true });
  const out = `${evidenceRoot}/render-evidence.json`;
  await writeFile(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  console.log(`written: ${out}`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
