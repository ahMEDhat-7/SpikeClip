/**
 * M1-08 `rendererVersion` fingerprint + bundled-font verification
 * (EDIT-DOCUMENT.md §8.2, §10.4, `TECH-05`/`O10`, decisions D-R05/D-R09).
 *
 * - `rendererVersion = sha256(JCS({ ffmpegVersion, ffmpegBuild,
 *   libassVersion, libx264Version, aacEncoder, fontSetSha256,
 *   threadPolicy, containerImageDigest }))` — computed at worker start
 *   from the ACTUAL binaries, exactly as §8.2 specifies. A component that
 *   cannot be probed fails closed: no version string is ever fabricated
 *   (TECH-05 failure fallback).
 * - `CONTAINER_IMAGE_DIGEST` is a required deployment input (the runtime
 *   image digest; `docker image inspect`). Development and CI are not the
 *   production container, so they must set a LABELED per-environment
 *   marker — the value records environment identity and is never invented
 *   silently; the probe throws when it is absent.
 * - `verifyBundledFonts` recomputes the O10 `fontSetSha256` from the real
 *   files (manifest algorithm: sha256 over filename-bytes immediately
 *   followed by file-bytes, per font file, ascending codepoint order,
 *   concatenated) and checks every font/licence hash against the closed
 *   `FONT_REGISTRY`. A mismatch is `ASSET_MISSING` territory — never a
 *   silent substitution, never `fc-cache` (BLK-012/D-009).
 *
 * Reproducibility proof: feeding the TECH-05 `facts.json` through
 * `computeRendererVersion` yields `85f49bce…` (gate register §7).
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  BUNDLED_FONT_FILES,
  DEFAULT_THREAD_POLICY,
  FONT_REGISTRY,
  FONT_SET_SHA256,
  hashDocument,
} from "@spikeclip/shared";

const execFileAsync = promisify(execFile);

/** The eight §8.2 components (closed shape — JCS input is exact). */
export interface RendererFacts {
  readonly ffmpegVersion: string;
  readonly ffmpegBuild: string;
  readonly libassVersion: string;
  readonly libx264Version: string;
  readonly aacEncoder: string;
  readonly fontSetSha256: string;
  readonly threadPolicy: string;
  readonly containerImageDigest: string;
}

export class RendererProbeError extends Error {
  public constructor(
    message: string,
    readonly component: string,
  ) {
    super(message);
    this.name = "RendererProbeError";
  }
}

export class FontAssetError extends Error {
  public constructor(
    message: string,
    readonly file: string,
  ) {
    super(message);
    this.name = "FontAssetError";
  }
}

/** §8.2 composition — pure JCS + SHA-256, same digest helper as documents. */
export async function computeRendererVersion(facts: RendererFacts): Promise<string> {
  return hashDocument(facts, (bytes) => new Uint8Array(createHash("sha256").update(bytes).digest()));
}

async function run(binary: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync(binary, args, {
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    return stdout;
  } catch (e) {
    const name = e instanceof Error ? e.name : "unknown";
    throw new RendererProbeError(`Probe command failed: ${binary}`, name);
  }
}

function requireMatch(text: string, re: RegExp, component: string): string {
  const m = re.exec(text);
  if (m === null) {
    throw new RendererProbeError(`Component not found in probe output`, component);
  }
  return m[1];
}

/** `libass-0.17.5-r0` / `libx264-0.164.3108-r1` (apk, TECH-05 runtime). */
function parseApkLine(output: string, pkg: string): string | null {
  const re = new RegExp(`^${pkg}-(\\S+)$`, "m");
  const m = re.exec(output);
  return m === null ? null : m[1];
}

/**
 * Non-alpine fallback (dev hosts, CI runners): locate the linked shared
 * library, map the path to its dpkg package, read the package version.
 */
async function dpkgVersion(ffmpegPath: string, lib: "libass" | "libx264"): Promise<string | null> {
  // `ldd` needs a FILE, not a command name: resolve a PATH-relative
  // binary (`ffmpeg`, the policy default) through `which` first, or the
  // dev-host fallback can never work.
  let target = ffmpegPath;
  if (!target.includes("/")) {
    try {
      target = (await run("which", [ffmpegPath])).trim();
    } catch {
      return null;
    }
    if (target === "") return null;
  }
  let ldd: string;
  try {
    ldd = await run("ldd", [target]);
  } catch {
    return null;
  }
  const so = new RegExp(`${lib}\\.so[^\\s]*\\s*=>\\s*(\\S+)`).exec(ldd);
  if (so === null || so[1] === "not") return null;
  // Debian merged-usr: ldd reports `/lib/...` while dpkg owns the
  // resolved `/usr/lib/...` path — resolve before searching.
  let soPath = so[1];
  try {
    soPath = await realpath(soPath);
  } catch {
    // keep the reported path; dpkg may still own it verbatim
  }
  let search: string;
  try {
    search = await run("dpkg-query", ["--search", soPath]);
  } catch {
    return null;
  }
  const pkg = /^([^:\n]+):/.exec(search);
  if (pkg === null) return null;
  try {
    const version = await run("dpkg-query", ["--show", "--showformat=${Version}", pkg[1]]);
    return version.trim() === "" ? null : version.trim();
  } catch {
    return null;
  }
}

async function probeLibraryVersion(ffmpegPath: string, pkg: string): Promise<string> {
  // Alpine runtime first (exact TECH-05 source: `apk info -v`).
  try {
    const apk = await run("apk", ["info", "-v", pkg]);
    const parsed = parseApkLine(apk, pkg);
    if (parsed !== null) return parsed;
  } catch {
    // not alpine / apk absent — fall through
  }
  const viaDpkg = await dpkgVersion(ffmpegPath, pkg as "libass" | "libx264");
  if (viaDpkg !== null) return viaDpkg;
  throw new RendererProbeError(`Could not determine ${pkg} version`, `${pkg}Version`);
}

/** Read + validate the required image-identity component (fail closed). */
function containerImageDigest(): string {
  const raw = process.env.CONTAINER_IMAGE_DIGEST;
  if (raw === undefined || raw === "") {
    throw new RendererProbeError(
      "CONTAINER_IMAGE_DIGEST is not set; the §8.2 fingerprint cannot be computed",
      "containerImageDigest",
    );
  }
  if (!/^sha256:[0-9a-f]{64}$/.test(raw)) {
    throw new RendererProbeError(
      "CONTAINER_IMAGE_DIGEST must be sha256:<64 hex>",
      "containerImageDigest",
    );
  }
  return raw;
}

/** Live probe of all eight §8.2 components (worker start, D-R05). */
export async function probeRendererFacts(ffmpegPath: string): Promise<RendererFacts> {
  const versionOut = await run(ffmpegPath, ["-version"]);
  const ffmpegVersion = requireMatch(versionOut, /^ffmpeg version (\S+)/m, "ffmpegVersion");
  const ffmpegBuild = requireMatch(versionOut, /^configuration:\s*(.+)$/m, "ffmpegBuild").trim();

  const encoders = await run(ffmpegPath, ["-encoders"]);
  if (!/^ A\.{4}D aac\b/m.test(encoders)) {
    throw new RendererProbeError("aac encoder not present in ffmpeg build", "aacEncoder");
  }

  const [libassVersion, libx264Version] = await Promise.all([
    probeLibraryVersion(ffmpegPath, "libass"),
    probeLibraryVersion(ffmpegPath, "libx264"),
  ]);

  return {
    ffmpegVersion,
    ffmpegBuild,
    libassVersion,
    libx264Version,
    aacEncoder: "aac",
    fontSetSha256: FONT_SET_SHA256,
    threadPolicy: `threads=${DEFAULT_THREAD_POLICY.threads};filter_threads=${DEFAULT_THREAD_POLICY.filterThreads}`,
    containerImageDigest: containerImageDigest(),
  };
}

let cachedVersion: Promise<string> | null = null;

/**
 * `rendererVersion` for this process, computed once at worker start from
 * live probes (§8.2). Callers treat a rejection as "render cannot start"
 * — the job fails closed with `INTERNAL`, never with a made-up value.
 */
export function getRendererVersion(ffmpegPath: string): Promise<string> {
  cachedVersion ??= probeRendererFacts(ffmpegPath).then(computeRendererVersion);
  return cachedVersion;
}

/** Test hook: drop the per-process cache (never used in production paths). */
export function resetRendererVersionCache(): void {
  cachedVersion = null;
}

function sha256Hex(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * O10 verification against the REAL files in `fontsDir` (D-R09):
 * 1. every bundled font file and licence file exists and matches its
 *    `FONT_REGISTRY` SHA-256;
 * 2. the manifest `fontSetSha256` algorithm reproduces the pinned
 *    `FONT_SET_SHA256` constant from those bytes.
 * Throws `FontAssetError` — the caller maps it to `ASSET_MISSING`
 * (terminal, no retry, no substitution).
 */
export async function verifyBundledFonts(fontsDir: string): Promise<void> {
  const entries = Object.values(FONT_REGISTRY);
  let setHashInput = Buffer.alloc(0);
  // BUNDLED_FONT_FILES is the ascending-codepoint order the algorithm
  // requires (pinned by TEST-CAPTIONS-FONTS).
  for (const file of BUNDLED_FONT_FILES) {
    let content: Buffer;
    try {
      content = await readFile(join(fontsDir, file));
    } catch {
      throw new FontAssetError("Bundled font file is missing", file);
    }
    const record = entries.find((e) => e.file === file);
    if (record === undefined) {
      throw new FontAssetError("Bundled font file is not in the registry", file);
    }
    if (sha256Hex(content) !== record.sha256) {
      throw new FontAssetError("Bundled font file hash does not match the registry", file);
    }
    setHashInput = Buffer.concat([setHashInput, Buffer.from(file, "utf8"), content]);
  }
  // Licences are part of O10's verified set (closure evidence includes
  // them; a swapped licence file is a failed verification, not a warning).
  for (const record of entries) {
    let licence: Buffer;
    try {
      licence = await readFile(join(fontsDir, record.licenseFile));
    } catch {
      throw new FontAssetError("Bundled licence file is missing", record.licenseFile);
    }
    if (sha256Hex(licence) !== record.licenseSha256) {
      throw new FontAssetError("Bundled licence file hash does not match the registry", record.licenseFile);
    }
  }
  if (sha256Hex(setHashInput) !== FONT_SET_SHA256) {
    throw new FontAssetError("fontSetSha256 does not match the pinned O10 set", "fontSetSha256");
  }
}
