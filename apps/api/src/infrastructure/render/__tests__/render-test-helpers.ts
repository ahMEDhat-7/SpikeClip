/**
 * M1-08 render test helpers (TEST-RENDER-*). NOT a spec file — the api
 * jest config matches `.*\.spec\.ts$` only, so this module is never run
 * directly; it is imported by the render specs.
 *
 * Everything here talks to the REAL stack: the compose Postgres
 * (`DATABASE_URL` or `apps/api/.env`), the real `ffmpeg`/`ffprobe`
 * binaries, the real bundled O10 fonts and real files on disk through a
 * disk-backed `StorageService`. No FFmpeg mocking exists in the M1-08
 * suite by design — `TECH-09` requires the actual worker rendering path.
 *
 * Fixtures are tagged per spec file and removed in `afterAll`; the DB is
 * shared with the dev environment, so cleanup is mandatory and
 * idempotent (the pattern from `edit-document-persistence.spec.ts`).
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { access, mkdir, readFile, rename, readdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import type { Readable } from "node:stream";
import { PrismaClient } from "@prisma/client";
import {
  computeProfileHash,
  getPublishedProfile,
  hashDocument,
  parseEditDocument,
  type DigestPort,
  type EditDocumentV1,
  type RenderProfile,
} from "@spikeclip/shared";
import type { PrismaService } from "../../database/prisma.service";
import type { StorageService } from "../../storage/storage.interface";
import { PrismaMediaAssetRepository } from "../../database/edit-document/prisma-media-asset.repository";
import { PrismaArtifactRepository } from "../../database/edit-document/prisma-artifact.repository";
import { PrismaEditRevisionRepository } from "../../database/edit-document/prisma-edit-revision.repository";
import { PrismaRenderJobRepository } from "../../database/edit-document/prisma-render-job.repository";
import { StagedMediaAssetService } from "../../database/edit-document/staged-media-asset.service";
import { defaultFontsDir, type RenderPolicy } from "../render-config";
import { RenderGlobalSlot } from "../global-render-slot.service";
import { getRendererVersion } from "../renderer-fingerprint";
import { renderDedupeKey, processRenderJob, type RenderWorkerDeps } from "../render-processor";

const execFileAsync = promisify(execFile);

/** Per-spec-file tag (each jest test file gets a fresh module registry). */
export const TAG = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const digest: DigestPort = (utf8) =>
  new Uint8Array(createHash("sha256").update(utf8).digest());

/**
 * Labeled per-environment `CONTAINER_IMAGE_DIGEST` marker (D-R05): dev/jest
 * is not the production container, so it records environment identity as
 * a deterministic sha256 of the label — never the production digest and
 * never silently absent (the probe throws without it).
 */
export const DEV_IMAGE_DIGEST =
  "sha256:" + createHash("sha256").update(`spikeclip-dev-jest:${TAG}`).digest("hex");

/** Set the fail-closed probe env before any `getRendererVersion` call. */
export function ensureRenderEnv(): void {
  if (process.env.CONTAINER_IMAGE_DIGEST === undefined || process.env.CONTAINER_IMAGE_DIGEST === "") {
    process.env.CONTAINER_IMAGE_DIGEST = DEV_IMAGE_DIGEST;
  }
}

function readEnvFileValue(name: string): string | undefined {
  try {
    // `__tests__` → render → infrastructure → src → apps/api
    const envPath = resolve(__dirname, "../../../../.env");
    const line = readFileSync(envPath, "utf8")
      .split("\n")
      .find((l) => l.startsWith(`${name}=`));
    return line === undefined ? undefined : line.slice(name.length + 1).trim();
  } catch {
    return undefined;
  }
}

/** DATABASE_URL from the environment, else `apps/api/.env` (dev compose). */
export function loadDatabaseUrl(): string {
  if (process.env.DATABASE_URL !== undefined && process.env.DATABASE_URL !== "") {
    return process.env.DATABASE_URL;
  }
  const fromFile = readEnvFileValue("DATABASE_URL");
  if (fromFile === undefined || fromFile === "") throw new Error("DATABASE_URL not found");
  return fromFile;
}

/** Any `KEY=value` from `apps/api/.env`, with live env taking precedence. */
export function loadEnvValue(name: string): string | undefined {
  const live = process.env[name];
  if (live !== undefined && live !== "") return live;
  return readEnvFileValue(name);
}

// ── Disk-backed storage (real files, no MinIO in unit scope) ─────────────────

/**
 * `StorageService` over a real directory. Keys are resolved inside the
 * root (traversal rejected), so the render processor's materialize and
 * the staged-commit flow exercise real file I/O end to end.
 */
export class DiskStorage implements StorageService {
  public readonly deleted: string[] = [];

  public constructor(private readonly root: string) {}

  private path(key: string): string {
    const base = resolve(this.root);
    const full = resolve(base, key);
    if (full !== base && !full.startsWith(base + sep)) {
      throw new Error(`Invalid storage key: ${key}`);
    }
    return full;
  }

  async upload(file: Buffer, key: string, _contentType: string): Promise<string> {
    const target = this.path(key);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file);
    return key;
  }

  async uploadFromFile(filePath: string, key: string, _contentType: string): Promise<string> {
    const target = this.path(key);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, await readFile(filePath));
    return key;
  }

  async getSignedUrl(key: string, _expiresInSec?: number): Promise<string> {
    return `disk:${key}`;
  }

  async createReadStream(key: string): Promise<Readable> {
    return createReadStream(this.path(key));
  }

  async delete(key: string): Promise<void> {
    this.deleted.push(key);
    await unlink(this.path(key));
  }

  /** Resolve a key to its absolute path (test assertions). */
  public absolutePath(key: string): string {
    return this.path(key);
  }
}

// ── Golden fixture documents ─────────────────────────────────────────────────
//
// Test-only deep import: the fixtures are NOT part of the shared package's
// public entry (PROP-01 forbids deep paths for CONSUMERS — the api's
// production code still imports only `@spikeclip/shared`), and they live
// outside the api workspace, so the relative path is the only resolution
// that typechecks and runs under ts-jest without new package exports.
export {
  fixtureZero,
  fixtureOne,
  fixture2aNfdText,
  styleDefault,
  styleAr,
  styleEn,
} from "../../../../../../packages/shared/src/edit-document/__fixtures__/builders";

// ── Render policy for tests ──────────────────────────────────────────────────

const TEST_TMP_ROOT = "/tmp/opencode/m108/tmp";

/**
 * Unique advisory-lock base per spec file so parallel jest workers can
 * never contend on the same slot key family (each file builds its own
 * policy; the CAP spec shares its key with the spawned harnesses via
 * `RENDER_SLOT_KEY`).
 */
export const SLOT_BASE = 400_000_000 + Math.floor(Math.random() * 1_000_000_000);

export interface TestPolicyOverrides {
  readonly slotKey?: number;
  readonly execTimeoutMs?: number;
  readonly leaseTtlMs?: number;
  readonly fontsDir?: string;
  readonly ffmpegPath?: string;
  readonly slotMaxWaitMs?: number;
  readonly slotPollMs?: number;
  readonly slotBusyDelayMs?: number;
  readonly tempRoot?: string;
  readonly cancelPollMs?: number;
}

export function buildTestPolicy(overrides: TestPolicyOverrides = {}): RenderPolicy {
  return {
    ffmpegPath: overrides.ffmpegPath ?? "ffmpeg",
    ffprobePath: "ffprobe",
    fontsDir: overrides.fontsDir ?? defaultFontsDir(),
    tempRoot: overrides.tempRoot ?? join(TEST_TMP_ROOT, TAG),
    leaseTtlMs: overrides.leaseTtlMs ?? 60_000,
    heartbeatMs: 15_000,
    execTimeoutMs: overrides.execTimeoutMs ?? 180_000,
    sigtermGraceMs: 5_000,
    cancelPollMs: overrides.cancelPollMs ?? 100,
    slotMaxWaitMs: overrides.slotMaxWaitMs ?? 30_000,
    slotPollMs: overrides.slotPollMs ?? 100,
    slotBusyDelayMs: overrides.slotBusyDelayMs ?? 500,
    globalCap: 1,
    globalSlotKey: overrides.slotKey ?? SLOT_BASE,
    slotTxTimeoutMs: 600_000,
    slotDatabaseUrl: loadDatabaseUrl(),
  };
}

// ── DB seed / cleanup ────────────────────────────────────────────────────────

export interface RenderSeed {
  readonly userId: string;
  readonly projectId: string;
  readonly clipIds: readonly string[];
  cleanup(): Promise<void>;
}

/** Seed user → project → source → scene → clips (tag-scoped, cleaned in afterAll). */
export async function seedRenderFixture(prisma: PrismaClient, clipCount = 1): Promise<RenderSeed> {
  const user = await prisma.user.create({
    data: { email: `render-${TAG}@spikeclip.test`, name: "RenderTest" },
    select: { id: true },
  });
  const project = await prisma.project.create({
    data: { userId: user.id, name: `render-${TAG}` },
    select: { id: true },
  });
  const source = await prisma.projectSource.create({
    data: {
      projectId: project.id,
      youtubeVideoId: `vid-${TAG}`,
      youtubeUrl: `https://www.youtube.com/watch?v=${TAG}`,
    },
    select: { id: true },
  });
  const scene = await prisma.projectScene.create({
    data: { projectId: project.id, sourceId: source.id, startTime: 0, endTime: 10, duration: 10 },
    select: { id: true },
  });
  const clipIds: string[] = [];
  for (let i = 0; i < clipCount; i += 1) {
    const clip = await prisma.generatedClip.create({
      data: { projectId: project.id, sceneId: scene.id, sourceId: source.id },
      select: { id: true },
    });
    clipIds.push(clip.id);
  }

  const cleanup = async (): Promise<void> => {
    await prisma.usageEvent.deleteMany({ where: { clipId: { in: clipIds } } });
    await prisma.renderJob.deleteMany({ where: { clipId: { in: clipIds } } });
    await prisma.editRevision.deleteMany({ where: { clipId: { in: clipIds } } });
    const artifacts = await prisma.artifact.findMany({
      where: { projectId: project.id },
      select: { id: true },
    });
    for (const art of artifacts) {
      await prisma.artifact.delete({ where: { id: art.id } }).catch(() => undefined);
    }
    const assets = await prisma.mediaAsset.findMany({
      where: { projectId: project.id },
      select: { id: true },
    });
    for (const asset of assets) {
      await prisma.mediaAsset.delete({ where: { id: asset.id } }).catch(() => undefined);
    }
    await prisma.generatedClip.deleteMany({ where: { id: { in: clipIds } } });
    await prisma.projectScene.deleteMany({ where: { id: scene.id } });
    await prisma.projectSource.deleteMany({ where: { id: source.id } });
    await prisma.project.deleteMany({ where: { id: project.id } });
    await prisma.user.deleteMany({ where: { id: user.id } });
  };

  return { userId: user.id, projectId: project.id, clipIds, cleanup };
}

// ── Render runtime context (dual Prisma pools + slot + deps) ────────────────

export interface RenderTestContext {
  readonly deps: RenderWorkerDeps;
  readonly policy: RenderPolicy;
  readonly storage: DiskStorage;
  readonly jobs: PrismaRenderJobRepository;
  readonly revisions: PrismaEditRevisionRepository;
  readonly mediaAssets: PrismaMediaAssetRepository;
  readonly staged: StagedMediaAssetService;
  readonly shared: PrismaClient;
  readonly slot: RenderGlobalSlot;
  readonly requeues: Array<{ jobId: string; delayMs: number }>;
  readonly workerId: string;
  close(): Promise<void>;
}

/**
 * Build the real worker dependency graph: shared CAS pool + DEDICATED
 * slot pool (D-R03 connection isolation), disk storage under `storageRoot`,
 * and a recording `requeue` (no BullMQ in unit scope — the queue-level
 * spec drives the real BullMQ worker separately).
 */
export function buildRenderContext(policy: RenderPolicy, storageRoot: string): RenderTestContext {
  const url = loadDatabaseUrl();
  const shared = new PrismaClient({ datasources: { db: { url } } });
  const slotClient = new PrismaClient({ datasources: { db: { url } } });
  const svc = shared as unknown as PrismaService;
  const storage = new DiskStorage(storageRoot);
  const jobs = new PrismaRenderJobRepository(svc);
  const revisions = new PrismaEditRevisionRepository(svc);
  const mediaAssets = new PrismaMediaAssetRepository(svc);
  const artifacts = new PrismaArtifactRepository(svc);
  const staged = new StagedMediaAssetService(svc, storage, mediaAssets, artifacts);
  const slot = new RenderGlobalSlot(slotClient, policy);
  const requeues: Array<{ jobId: string; delayMs: number }> = [];
  const workerId = `jest.${process.pid}.${TAG}`;

  const deps: RenderWorkerDeps = {
    jobs,
    revisions,
    mediaAssets,
    staged,
    storage,
    policy,
    slot,
    requeue: async (jobId, delayMs) => {
      requeues.push({ jobId, delayMs });
    },
    workerId,
  };

  return {
    deps,
    policy,
    storage,
    jobs,
    revisions,
    mediaAssets,
    staged,
    shared,
    slot,
    requeues,
    workerId,
    close: async () => {
      await slot.close();
      await shared.$disconnect();
    },
  };
}

// ── Source fixture video (real ffmpeg, shared across spec files) ────────────

const SHARED_ASSET_DIR = "/tmp/opencode/m108/assets";
const SHARED_SOURCE_KEY = "source/source-v1.mp4";

export interface SourceFixture {
  /** Storage key inside the consuming storage root (DiskStorage / CLIPS_DIR). */
  readonly storageKey: string;
  readonly absolutePath: string;
  readonly sha256: string;
  readonly bytes: string;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** ffprobe a file; throws when unreadable. */
export async function ffprobeFile(
  path: string,
): Promise<{ streams: Array<Record<string, unknown>>; format: Record<string, unknown> }> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    ["-v", "error", "-show_streams", "-show_format", "-of", "json", path],
    { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 },
  );
  return JSON.parse(stdout) as { streams: Array<Record<string, unknown>>; format: Record<string, unknown> };
}

async function isValidSource(path: string): Promise<boolean> {
  try {
    const probe = await ffprobeFile(path);
    const video = probe.streams.find((s) => s.codec_type === "video");
    const duration = Number(probe.format.duration ?? "0");
    return (
      video !== undefined &&
      video.width === 1920 &&
      video.height === 1080 &&
      Number.isFinite(duration) &&
      duration >= 44 &&
      probe.streams.some((s) => s.codec_type === "audio")
    );
  } catch {
    return false;
  }
}

/**
 * Ensure the shared 45 s 1920×1080 + audio fixture exists (generated once
 * per machine state with real ffmpeg; atomic rename so parallel spec
 * files never read a half-written file). Returns its key/hash/size — the
 * caller installs it under its own storage root.
 */
export async function ensureSharedSourceFixture(): Promise<SourceFixture> {
  await mkdir(SHARED_ASSET_DIR, { recursive: true });
  const finalPath = join(SHARED_ASSET_DIR, SHARED_SOURCE_KEY);
  if (!(await isValidSource(finalPath))) {
    const tmpPath = join(SHARED_ASSET_DIR, `gen-${TAG}-${process.pid}.mp4`);
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-f", "lavfi",
        "-i", "testsrc2=size=1920x1080:rate=30",
        "-f", "lavfi",
        "-i", "sine=frequency=440:sample_rate=48000",
        "-t", "45",
        "-c:v", "libx264",
        "-preset", "ultrafast",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        "-b:a", "96k",
        "-shortest",
        tmpPath,
      ],
      { timeout: 300_000, maxBuffer: 4 * 1024 * 1024 },
    );
    if (!(await isValidSource(tmpPath))) {
      throw new Error("generated fixture source failed ffprobe validation");
    }
    await mkdir(dirname(finalPath), { recursive: true });
    await rename(tmpPath, finalPath).catch(async (e: unknown) => {
      // Another parallel spec file won the race — keep its file.
      if (!(await isValidSource(finalPath))) throw e;
      await unlink(tmpPath).catch(() => undefined);
    });
  }
  const content = await readFile(finalPath);
  return {
    storageKey: SHARED_SOURCE_KEY,
    absolutePath: finalPath,
    sha256: createHash("sha256").update(content).digest("hex"),
    bytes: String(content.byteLength),
  };
}

/** Copy the shared fixture into `root` under its storage key (real bytes). */
export async function installSourceFixture(root: string, fixture: SourceFixture): Promise<string> {
  const target = join(root, fixture.storageKey);
  if (!(await exists(target))) {
    await mkdir(dirname(target), { recursive: true });
    const content = await readFile(fixture.absolutePath);
    const tmp = `${target}.partial-${process.pid}`;
    await writeFile(tmp, content);
    await rename(tmp, target);
  }
  return fixture.storageKey;
}

/** Register the source fixture as a `source` MediaAsset row for a project. */
export async function createSourceAsset(
  prisma: PrismaClient,
  projectId: string,
  fixture: SourceFixture,
): Promise<string> {
  const row = await prisma.mediaAsset.create({
    data: {
      projectId,
      kind: "source",
      bucket: "test-bucket",
      storageKey: fixture.storageKey,
      sha256: fixture.sha256,
      bytes: BigInt(fixture.bytes),
      contentType: "video/mp4",
    },
    select: { id: true },
  });
  return row.id;
}

// ── Fixture documents ────────────────────────────────────────────────────────

export interface PreparedDocument {
  readonly document: EditDocumentV1;
  readonly hash: string;
}

/**
 * Re-point a golden fixture at a real MediaAsset id (the fixtures pin
 * `asset-source-1`; real rows get generated ids) and produce the parsed,
 * hashable form — `parseEditDocument` output IS the hash input (§1.2),
 * so the revision hash is computed over exactly what gets persisted.
 */
export async function prepareDocumentAsync(
  base: EditDocumentV1,
  assetId: string,
): Promise<PreparedDocument> {
  const audio =
    base.audio.kind === "source" ? { ...base.audio, sourceAssetId: assetId } : base.audio;
  const candidate = { ...base, source: { ...base.source, assetId }, audio };
  const parsed = parseEditDocument(candidate);
  if (!parsed.ok) {
    throw new Error(`fixture document invalid: ${parsed.error.code} ${parsed.error.message}`);
  }
  const hash = await hashDocument(parsed.value, digest);
  return { document: parsed.value, hash };
}

// ── Job creation ─────────────────────────────────────────────────────────────

export interface RenderJobSetup {
  readonly jobId: string;
  readonly revisionId: string;
  readonly hash: string;
  readonly profile: RenderProfile | null;
  readonly profileId: string;
  readonly profileVersion: number;
  readonly profileHash: string;
  readonly rendererVersion: string;
  readonly dedupeKey: string;
}

export interface CreateJobArgs {
  readonly tenantUserId: string;
  readonly clipId: string;
  readonly document: unknown;
  readonly hash: string;
  readonly revision?: number;
  readonly profileId?: string;
  readonly profileVersion?: number;
  /** Override for mismatch tests; otherwise computed from the published profile. */
  readonly profileHash?: string;
  readonly rendererVersion?: string;
}

/**
 * Create an `EditRevision` (hash re-verified at write by the repository)
 * plus its `RenderJob` row with the §11.2 server-derived dedupe key.
 */
export async function createRenderJob(
  ctx: RenderTestContext,
  args: CreateJobArgs,
): Promise<RenderJobSetup> {
  const profileId = args.profileId ?? "vertical-1080x1920";
  const profileVersion = args.profileVersion ?? 1;
  const profile = getPublishedProfile(profileId, profileVersion);
  const profileHash =
    args.profileHash ?? (profile === null ? "" : await computeProfileHash(profile, digest));
  if (profileHash === "") {
    throw new Error(`profile ${profileId}@${profileVersion} is not published`);
  }
  const rendererVersion = args.rendererVersion ?? (await getRendererVersion(ctx.policy.ffmpegPath));

  const revision = await ctx.revisions.create({
    tenantUserId: args.tenantUserId,
    clipId: args.clipId,
    revision: args.revision ?? 1,
    hash: args.hash,
    document: args.document,
  });

  const dedupeKey = renderDedupeKey(
    args.clipId,
    args.hash,
    profileId,
    profileVersion,
    profileHash,
    rendererVersion,
  );
  const job = await ctx.jobs.create({
    tenantUserId: args.tenantUserId,
    clipId: args.clipId,
    editRevisionId: revision.id,
    dedupeKey,
    rendererVersion,
    profileId,
    profileVersion,
    profileHash,
  });

  return {
    jobId: job.id,
    revisionId: revision.id,
    hash: args.hash,
    profile,
    profileId,
    profileVersion,
    profileHash,
    rendererVersion,
    dedupeKey,
  };
}

// ── Polling / filesystem assertions ──────────────────────────────────────────

export async function waitFor<T>(
  probe: () => Promise<T | null>,
  opts: { readonly timeoutMs: number; readonly intervalMs?: number; readonly label: string },
): Promise<T> {
  const interval = opts.intervalMs ?? 50;
  const deadline = Date.now() + opts.timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== null) return value;
    if (Date.now() >= deadline) throw new Error(`waitFor timed out: ${opts.label}`);
    await new Promise((r) => setTimeout(r, interval));
  }
}

/** Entries of the policy temp root (the processor mkdtemps `job-*` under it). */
export async function listTempEntries(policy: RenderPolicy): Promise<string[]> {
  try {
    return await readdir(policy.tempRoot);
  } catch {
    return [];
  }
}

export function jobTempDirs(entries: readonly string[], jobId: string): string[] {
  return entries.filter((e) => e.startsWith(`job-${jobId}-`));
}

/** Re-run the live renderer probe (cache dropped) — determinism checks. */
export async function freshRendererVersion(ffmpegPath: string): Promise<string> {
  const { resetRendererVersionCache } = await import("../renderer-fingerprint");
  resetRendererVersionCache();
  try {
    return await getRendererVersion(ffmpegPath);
  } finally {
    // Restore the warm cache for the rest of the spec file.
    resetRendererVersionCache();
    await getRendererVersion(ffmpegPath);
  }
}
