/**
 * M1-10 — v1 application service (C-08/C-09/C-15/C-16).
 *
 * All tenant scoping goes through the M1-05 repository ports (TECH-13).
 * The only document-validation boundary is `parseEditDocument` (shared);
 * this module never hand-validates a document.
 *
 * Bootstrap decision: `baseRevision = 0` has no stored document, so the
 * server derives one from the clip's source MediaAsset (probe + sha256).
 * This is recorded in gate register §7 TECH-10.
 */
import { Inject, Injectable, Logger } from "@nestjs/common";
import { createHash } from "node:crypto";
import {
  applyCommands,
  canonicalizeDocument,
  computeProfileHash,
  getPublishedProfile,
  hashDocument,
  parseEditDocument,
  PROFILE_REGISTRY,
  generateCuesFromTranscript,
  MAX_COMMANDS_PER_BATCH,
  MAX_TRACK_CUES,
  parseStoredTranscript,
  validateCommands,
  type DigestPort,
  type EditCommand,
  type EditDocumentV1,
} from "@spikeclip/shared";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { ProjectAccessService } from "../../application/services/project-access.service";
import { BudgetService } from "../../application/services/budget.service";
import {
  EDIT_REVISION_REPOSITORY,
  RENDER_JOB_REPOSITORY,
  USAGE_EVENT_REPOSITORY,
  type EditRevisionRepository,
  type RenderJobRepository,
  type UsageEventRepository,
} from "../../domain/repositories/edit-document.repositories";
import {
  type EditRevisionRecord,
  type RenderJobDto,
  type RenderJobRecord,
  type RenderJobStatus,
} from "../../domain/repositories/edit-document-records";
import { PersistenceError } from "../../domain/errors/persistence-error";
import { renderDedupeKey } from "../../infrastructure/render/render-processor";
import { getRendererVersion } from "../../infrastructure/render/renderer-fingerprint";
import { loadOwnedClip, type V1ClipOwner } from "./v1-clip-lookup";
import { V1ApiException, V1ResourceNotFound, type V1FieldError, type V1ProblemCode } from "./v1-exceptions";
import { V1RenderDownloadSigner } from "./v1-render-download-signer";
import { V1_RENDER_JOB_PUBLISHER, type RenderJobPublisher } from "./v1-render-publisher";

const DIGEST: DigestPort = (utf8: Uint8Array): Uint8Array =>
  new Uint8Array(createHash("sha256").update(utf8).digest());

const DEFAULT_PROFILE_ID = "vertical-1080x1920";
const MAX_DOCUMENT_BYTES = 256 * 1024;

export interface CreateRevisionResult {
  readonly id: string;
  readonly revision: number;
  readonly hash: string;
  readonly document: EditDocumentV1;
  readonly reused: boolean;
}

/** B7 — result of `seedCaptions` (POST /v1/clips/:id/captions/seed). */
export interface SeedCaptionsResult {
  readonly revision: number;
  /** Cues added by this call. */
  readonly added: number;
  /** Cues skipped because their deterministic id already existed (append). */
  readonly skipped: number;
  /** Cues the generator produced for this transcript. */
  readonly total: number;
  readonly language: string;
  readonly document: EditDocumentV1;
}

export interface CreateRenderResult {
  readonly dto: RenderJobDto;
  readonly created: boolean;
}

export interface RenderEventState {
  readonly renderId: string;
  readonly status: RenderJobStatus;
  readonly progress: number | null;
  readonly qaOutcome: string | null;
  readonly errorCode: string | null;
  readonly updatedAt: string;
}

export interface ResolvedDownload {
  readonly renderId: string;
  readonly displayName: string;
  readonly storageKey: string;
  readonly contentType: string;
}

/** Convert an internal record to the public RenderJobDto (no internals). */
export function toRenderJobDto(r: RenderJobRecord): RenderJobDto {
  return {
    id: r.id,
    status: r.status,
    progress: r.progress,
    profileId: r.profileId,
    profileVersion: r.profileVersion,
    profileHash: r.profileHash,
    qaOutcome: r.qaOutcome,
    errorCode: r.errorCode === null ? null : mapWorkerErrorCode(r.errorCode),
    errorMessage: r.errorMessage,
    createdAt: r.createdAt,
    startedAt: r.startedAt,
    completedAt: r.completedAt,
  };
}

interface ProbeSummary {
  readonly durationMs: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly hasAudio: boolean;
  readonly rotation: 0 | 90 | 180 | 270;
  readonly sar: string;
  readonly pixelFormat: string;
  readonly audioSampleRate: number | null;
  readonly audioChannels: number | null;
}

function probeFromAsset(probeJson: unknown): ProbeSummary {
  const p = (probeJson !== null && typeof probeJson === "object" ? probeJson : {}) as Record<string, unknown>;
  const num = (v: unknown, fallback: number): number =>
    typeof v === "number" && Number.isFinite(v) ? v : fallback;
  const str = (v: unknown, fallback: string): string => (typeof v === "string" ? v : fallback);
  const rot = num(p.rotation, 0);
  const rotation: 0 | 90 | 180 | 270 =
    rot === 90 || rot === 180 || rot === 270 ? rot : 0;
  return {
    durationMs: Math.max(1, Math.floor(num(p.durationMs, 90_000))),
    width: Math.max(2, Math.floor(num(p.width, 1920))),
    height: Math.max(2, Math.floor(num(p.height, 1080))),
    fps: num(p.fps, 30),
    hasAudio: p.hasAudio === true,
    rotation,
    sar: str(p.sampleAspectRatio, "1:1"),
    pixelFormat: str(p.pixelFormat, "yuv420p"),
    audioSampleRate: typeof p.audioSampleRate === "number" ? Math.floor(p.audioSampleRate) : 48_000,
    audioChannels: typeof p.audioChannels === "number" ? Math.floor(p.audioChannels) : 2,
  };
}

@Injectable()
export class V1Service {
  private readonly logger = new Logger(V1Service.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EDIT_REVISION_REPOSITORY) private readonly revisions: EditRevisionRepository,
    @Inject(RENDER_JOB_REPOSITORY) private readonly jobs: RenderJobRepository,
    @Inject(USAGE_EVENT_REPOSITORY) private readonly usage: UsageEventRepository,
    @Inject(V1_RENDER_JOB_PUBLISHER) private readonly publisher: RenderJobPublisher,
    private readonly signer: V1RenderDownloadSigner,
    private readonly access: ProjectAccessService,
    private readonly budget: BudgetService,
  ) {}

  // ── C-08 — edits ──────────────────────────────────────────────────────────

  async createRevision(
    user: { userId: string },
    clipId: string,
    baseRevision: number,
    commandsRaw: unknown[],
    idempotencyKey: string | null,
  ): Promise<CreateRevisionResult> {
    const clip = await loadOwnedClip(this.prisma, this.access, clipId, user.userId, "edit");
    // Repository tenancy key = project creator (B7): authorization already
    // happened at the boundary; `createdBy` keeps the real actor below.
    const previous = await this.revisions.findByRevision(clipId, baseRevision, clip.userId);

    // No-op batch: a no-op returns the current revision with 200, writes
    // nothing (EDIT-DOCUMENT.md §5.3). Bootstrap at base 0 still creates
    // the initial document from source media.
    if (commandsRaw.length === 0 && previous !== null) {
      return {
        id: previous.id,
        revision: previous.revision,
        hash: previous.hash,
        document: this.parseStored(previous),
        reused: true,
      };
    }

    const base: EditDocumentV1 =
      previous === null
        ? await this.bootstrapDocument(clip)
        : this.parseStored(previous);
    const nextRevision = baseRevision + 1;

    // Boundary 1 — shared validator (types/shapes + 100-command cap).
    const cmdErr = validateCommands(commandsRaw);
    if (cmdErr !== null) {
      throw new V1ApiException(
        cmdErr.code === "INVALID_COMMAND_BATCH" ? "INVALID_COMMAND_BATCH" : "INVALID_COMMAND",
        cmdErr.message,
      );
    }
    // Boundary 2 — pure reducer over the published profile registry.
    const result = applyCommands(base, commandsRaw as readonly EditCommand[], { profiles: PROFILE_REGISTRY });
    if (!result.ok) {
      const fieldErrors: V1FieldError[] | undefined =
        result.error.path !== undefined
          ? [{
              path: result.error.path.join("/"),
              code: this.commandErrorCode(result.error.code),
              message: result.error.message,
            }]
          : undefined;
      throw new V1ApiException(this.commandErrorCode(result.error.code), result.error.message, fieldErrors);
    }
    const document = result.value;
    // Boundary 3 — canonical bytes + 256 KiB cap + server-side hash.
    if (canonicalizeDocument(document).byteLength > MAX_DOCUMENT_BYTES) {
      throw new V1ApiException("DOCUMENT_LIMIT_EXCEEDED", "Canonical document exceeds the 256 KiB limit.");
    }
    const hash = await hashDocument(document, DIGEST);

    // Detect idempotent replay BEFORE the write (the repository also
    // enforces key semantics, but we need 200-vs-201 for the response).
    const before: readonly EditRevisionRecord[] =
      idempotencyKey === null ? [] : await this.revisions.findByClip(clipId, clip.userId);

    let record: EditRevisionRecord;
    try {
      record = await this.revisions.create({
        tenantUserId: clip.userId,
        clipId,
        revision: nextRevision,
        hash,
        document,
        idempotencyKey,
        createdBy: user.userId,
      });
    } catch (e) {
      throw this.mapPersistenceError(e);
    }
    const reused = before.some((r) => r.id === record.id);
    return { id: record.id, revision: record.revision, hash: record.hash, document, reused };
  }

  async listRevisions(clipId: string, user: { userId: string }): Promise<EditRevisionRecord[]> {
    const clip = await loadOwnedClip(this.prisma, this.access, clipId, user.userId, "view");
    return this.revisions.findByClip(clipId, clip.userId);
  }

  async getRevision(clipId: string, revision: number, user: { userId: string }): Promise<EditRevisionRecord> {
    const clip = await loadOwnedClip(this.prisma, this.access, clipId, user.userId, "view");
    if (revision === 0) {
      const document = await this.bootstrapDocument(clip);
      return {
        id: "00000000-0000-0000-0000-000000000000",
        clipId,
        revision: 0,
        hash: await hashDocument(document, DIGEST),
        document,
        idempotencyKey: null,
        createdBy: null,
        createdAt: new Date(0),
      };
    }
    const record = await this.revisions.findByRevision(clipId, revision, clip.userId);
    if (record === null) throw new V1ResourceNotFound();
    return record;
  }

  // ── B7 — caption seeding from the ContentMap ──────────────────────────────

  /**
   * Generate caption cues from the clip's source transcript and append them
   * to revision 0 as `AddCaptionCue` commands (the B2→B7 wiring promise:
   * `generateCuesFromTranscript` feeds the editor path).
   *
   * Semantics:
   * - `mode = "append"` (default): cues are added after the current document's
   *   existing cues, skipping ids that already exist (idempotent per cue id).
   * - `mode = "replace"`: all existing cues are deleted first (D2 — no
   *   second-segment creation; deletes are explicit `DeleteCaptionCue`s).
   * - the batch builds on the CURRENT head revision (bootstrap when none is
   *   stored), so seeding twice is a no-op instead of a revision conflict.
   */
  async seedCaptions(
    user: { userId: string },
    clipId: string,
    mode: "append" | "replace",
  ): Promise<SeedCaptionsResult> {
    const clip = await loadOwnedClip(this.prisma, this.access, clipId, user.userId, "edit");
    const segments = await this.loadTranscriptSegments(clip.sourceId);
    if (segments === null || segments.length === 0) {
      throw new V1ApiException(
        "TRANSCRIPT_UNAVAILABLE",
        "No transcript is available for this clip's source yet.",
      );
    }

    // Operate on the CURRENT head document so re-seeding is idempotent
    // (deterministic cue ids are skipped) instead of colliding on revision 1.
    const stored = await this.revisions.findByClip(clipId, clip.userId);
    const head = stored.reduce<EditRevisionRecord | null>(
      (max, record) => (max === null || record.revision > max.revision ? record : max),
      null,
    );
    const current = head !== null ? this.parseStored(head) : await this.bootstrapDocument(clip);
    const baseRevision = head !== null ? head.revision : 0;
    const existingIds = new Set(current.captions.cues.map((cue) => cue.id));

    // Cue times are TIMELINE-relative (invariant I-11: inside [0, duration]),
    // while the transcript is SOURCE-absolute. Project the transcript into the
    // head document's segment window before generating, so cues for a clip
    // that starts at minute 5 land at second 0 of the clip, not at 300 000 ms.
    const segment = current.video.segments[0];
    const durationMs = segment.durationMs;
    const toTimelineSeconds = (sourceSeconds: number): number =>
      (sourceSeconds * 1000 - segment.sourceStartMs) / 1000;
    const localSegments = segments
      .map((seg) => ({
        ...seg,
        start: toTimelineSeconds(seg.start),
        end: toTimelineSeconds(seg.end),
      }))
      .filter((seg) => seg.end > 0 && seg.start < durationMs / 1000)
      .map((seg) => ({
        ...seg,
        start: Math.max(0, seg.start),
        end: Math.min(durationMs / 1000, seg.end),
      }))
      .filter((seg) => seg.end > seg.start);
    if (localSegments.length === 0) {
      throw new V1ApiException(
        "TRANSCRIPT_UNAVAILABLE",
        "Transcript does not overlap this clip's time range.",
      );
    }

    const track = generateCuesFromTranscript(localSegments, { maxCues: MAX_TRACK_CUES });
    if (track.cues.length === 0) {
      throw new V1ApiException("TRANSCRIPT_UNAVAILABLE", "Transcript produced no caption cues.");
    }
    // Dominant language, mirroring the generator's rule: ar wins over en.
    const cueLanguages = track.cues.map((cue) => cue.language);
    const language = cueLanguages.includes("ar")
      ? "ar"
      : cueLanguages.includes("en")
        ? "en"
        : "und";

    const commands: EditCommand[] = [];
    if (mode === "replace") {
      for (const cue of current.captions.cues) {
        commands.push({ type: "DeleteCaptionCue", cueId: cue.id });
      }
    }
    // Append must never produce overlapping cues (invariant I-12): a manual
    // cue already occupying a window wins over the generated one, which is
    // skipped and reported rather than silently corrupting the document.
    const overlapsExisting = (cue: { startMs: number; endMs: number }): boolean =>
      current.captions.cues.some(
        (existing) => cue.startMs < existing.endMs && existing.startMs < cue.endMs,
      );
    let skipped = 0;
    let added = 0;
    for (const cue of track.cues) {
      if (mode === "append" && (existingIds.has(cue.id) || overlapsExisting(cue))) {
        skipped += 1;
        continue;
      }
      commands.push({ type: "AddCaptionCue", cue });
      added += 1;
    }

    if (commands.length === 0) {
      return {
        revision: baseRevision,
        added: 0,
        skipped,
        total: track.cues.length,
        language,
        document: current,
      };
    }

    // The shared batch cap is 100 commands; seed long transcripts in
    // deterministic batches, each building on the previous revision.
    let revision = baseRevision;
    let document = current;
    for (let i = 0; i < commands.length; i += MAX_COMMANDS_PER_BATCH) {
      const batch = commands.slice(i, i + MAX_COMMANDS_PER_BATCH);
      const applied = await this.createRevision(user, clipId, revision, batch, null);
      revision = applied.revision;
      document = applied.document;
    }
    return { revision, added, skipped, total: track.cues.length, language, document };
  }

  /** Read the source's transcript segments, or null when none is usable. */
  private async loadTranscriptSegments(
    sourceId: string,
  ): Promise<readonly import("@spikeclip/shared").TranscriptSegment[] | null> {
    const contentMap = await this.prisma.contentMap.findFirst({
      where: { projectSourceId: sourceId },
      orderBy: { version: "desc" },
      select: { segments: true },
    });
    if (contentMap === null) return null;
    // Shared zod boundary — the stored payload is untrusted (PROP-01).
    const parsed = parseStoredTranscript(contentMap.segments);
    if (!parsed.ok) {
      this.logger.warn(`ContentMap transcript rejected for source=${sourceId}: ${parsed.error}`);
      return null;
    }
    return parsed.segments;
  }

  // ── C-09 — renders ─────────────────────────────────────────────────────────

  async createRenderJob(
    user: { userId: string },
    clipId: string,
    revision: number,
    profileId: string | undefined,
  ): Promise<CreateRenderResult> {
    const clip = await loadOwnedClip(this.prisma, this.access, clipId, user.userId, "edit");
    const wanted = profileId ?? DEFAULT_PROFILE_ID;
    const profile = getPublishedProfile(wanted, 1);
    if (profile === null) throw new V1ApiException("DOCUMENT_INVALID", "Profile is not published.");

    // Resolve the revision row (bootstrap/persist revision 0 if needed).
    let revisionRow = await this.revisions.findByRevision(clipId, revision, clip.userId);
    if (revisionRow === null) {
      if (revision !== 0) throw new V1ResourceNotFound();
      revisionRow = await this.ensureBootstrapRevision(clip, clip.userId);
    }
    const stored = this.parseStored(revisionRow);
    const recomputed = await hashDocument(stored, DIGEST);
    if (recomputed !== revisionRow.hash) {
      throw new V1ApiException("DOCUMENT_HASH_COLLISION", "Stored revision hash mismatch.");
    }

    const profileHash = await computeProfileHash(profile, DIGEST);
    const rendererVersion = await getRendererVersion("ffmpeg");
    const dedupeKey = renderDedupeKey(
      clipId,
      revisionRow.hash,
      profile.id,
      profile.version,
      profileHash,
      rendererVersion,
    );

    const before = await this.jobs.findByClip(clipId, clip.userId);
    // C3c — PRD §16 fail-closed monthly cap, checked after authz and only
    // when this request would create NEW render spend: a dedupe replay of
    // an existing job (idempotent 200) costs nothing and stays allowed.
    if (!before.some((r) => r.dedupeKey === dedupeKey)) {
      await this.budget.assertWithinBudget();
    }
    let record: RenderJobRecord;
    try {
      record = await this.jobs.create({
        tenantUserId: clip.userId,
        clipId,
        editRevisionId: revisionRow.id,
        dedupeKey,
        rendererVersion,
        profileId: profile.id,
        profileVersion: profile.version,
        profileHash,
      });
    } catch (e) {
      throw this.mapPersistenceError(e);
    }
    const created = !before.some((r) => r.dedupeKey === dedupeKey);
    if (created) await this.enqueueRenderJob(record.id);
    return { dto: toRenderJobDto(record), created };
  }

  async getRenderJob(clipId: string, user: { userId: string }, renderId: string): Promise<RenderJobDto> {
    const clip = await loadOwnedClip(this.prisma, this.access, clipId, user.userId, "view");
    const row = await this.jobs.findRecordById(renderId, clip.userId);
    if (row === null || row.clipId !== clip.clipId) throw new V1ResourceNotFound();
    return toRenderJobDto(row);
  }

  async listRenderJobs(clipId: string, user: { userId: string }): Promise<RenderJobDto[]> {
    const clip = await loadOwnedClip(this.prisma, this.access, clipId, user.userId, "view");
    const rows = await this.jobs.findByClip(clipId, clip.userId);
    return rows.map(toRenderJobDto);
  }

  /**
   * Persist dispatch intent before touching Redis. The maintenance relay is
   * the durable delivery path; the immediate publish is only a latency
   * optimization. Deterministic BullMQ IDs make the relay's retry safe if
   * the API dies after Redis accepts the job but before the outbox ack.
   */
  async enqueueRenderJob(renderId: string): Promise<void> {
    const dedupeKey = `render.job.requested:${renderId}`;
    await this.prisma.outboxEvent.upsert({
      where: { dedupeKey },
      create: {
        eventType: "render.job.requested",
        aggregateId: renderId,
        schemaVersion: 1,
        dedupeKey,
        payload: { jobId: renderId },
      },
      update: {},
    });

    try {
      const bullJobId = await this.publisher.publish(renderId);
      await this.prisma.renderJob.updateMany({
        where: { id: renderId, status: "queued" },
        data: { bullJobId },
      });
      await this.prisma.outboxEvent.updateMany({
        where: { dedupeKey, status: "pending" },
        data: {
          status: "delivered",
          deliveredAt: new Date(),
          leaseToken: null,
          leaseUntil: null,
          lastError: null,
        },
      });
    } catch (error) {
      // Do not fail an already-persisted render request because Redis is
      // unavailable. The outbox relay will retry with bounded backoff.
      this.logger.warn(
        `Render dispatch deferred to outbox renderId=${renderId}: ${error instanceof Error ? error.message.slice(0, 160) : "queue unavailable"}`,
      );
    }
  }

  // ── C-16 — SSE state ──────────────────────────────────────────────────────

  async renderEventState(clipId: string, user: { userId: string }, renderId: string): Promise<RenderEventState> {
    const clip = await loadOwnedClip(this.prisma, this.access, clipId, user.userId, "view");
    const row = await this.jobs.findRecordById(renderId, clip.userId);
    if (row === null || row.clipId !== clip.clipId) throw new V1ResourceNotFound();
    const updatedAt = row.completedAt ?? row.startedAt ?? row.leaseExpiresAt ?? row.createdAt;
    return {
      renderId: row.id,
      status: row.status,
      progress: row.progress,
      qaOutcome: row.qaOutcome,
      errorCode: row.errorCode === null ? null : mapWorkerErrorCode(row.errorCode),
      updatedAt: updatedAt.toISOString(),
    };
  }

  // ── C-15 — download ───────────────────────────────────────────────────────

  async resolveDownload(
    clipId: string,
    user: { userId: string },
    renderId: string,
  ): Promise<ResolvedDownload> {
    const clip = await loadOwnedClip(this.prisma, this.access, clipId, user.userId, "view");
    const row = await this.jobs.findRecordById(renderId, clip.userId);
    if (row === null || row.clipId !== clip.clipId) throw new V1ResourceNotFound();

    const ready =
      (row.status === "completed" || row.status === "completed_with_warnings") &&
      row.artifactId !== null &&
      (row.qaOutcome === "pass" || row.qaOutcome === "pass_with_warnings");
    if (!ready) throw new V1ApiException("DOWNLOAD_NOT_READY", "Render is not ready for download.");

    const artifact = await this.prisma.artifact.findUnique({
      where: { id: row.artifactId ?? "" },
      select: {
        mediaAsset: {
          select: { storageKey: true, contentType: true, bytes: true, projectId: true },
        },
      },
    });
    const media = artifact?.mediaAsset;
    if (media === null || media === undefined || media.projectId !== clip.projectId) {
      throw new V1ApiException("DOWNLOAD_NOT_READY", "Render artifact has no linked media asset.");
    }

    // Audit event {actor, clipId, renderId, at} — WITHOUT the signed URL.
    void this.usage
      .log({ clipId, renderJobId: renderId, kind: "download.bytes", bytes: media.bytes.toString() })
      .catch((e: unknown) => this.logger.warn(`download audit failed: ${String(e)}`));
    this.logger.log(`v1 download issued renderId=${renderId} actor=${user.userId}`);

    return {
      renderId,
      displayName: `clip-${clip.clipId.slice(0, 8)}.mp4`,
      storageKey: media.storageKey,
      contentType: media.contentType,
    };
  }

  /** Look up a render for the public signed-file route (no tenant context). */
  async findRenderForFile(renderId: string): Promise<{ storageKey: string; contentType: string } | null> {
    const row = await this.jobs.findForWorker(renderId);
    if (row === null || row.artifactId === null) return null;
    const artifact = await this.prisma.artifact.findUnique({
      where: { id: row.artifactId },
      select: { mediaAsset: { select: { storageKey: true, contentType: true } } },
    });
    if (artifact?.mediaAsset === null || artifact?.mediaAsset === undefined) return null;
    return { storageKey: artifact.mediaAsset.storageKey, contentType: artifact.mediaAsset.contentType };
  }

  /** Signer used by the download controller (kept behind the service). */
  get downloadSigner(): V1RenderDownloadSigner {
    return this.signer;
  }

  // ── internals ─────────────────────────────────────────────────────────────

  private parseStored(record: EditRevisionRecord): EditDocumentV1 {
    const parsed = parseEditDocument(record.document);
    if (!parsed.ok) {
      throw new V1ApiException("DOCUMENT_HASH_COLLISION", "Stored revision failed re-validation.");
    }
    return parsed.value;
  }

  private async ensureBootstrapRevision(clip: V1ClipOwner, userId: string): Promise<EditRevisionRecord> {
    const existing = (await this.revisions.findByClip(clip.clipId, userId)).find((r) => r.revision === 0);
    if (existing !== undefined) return existing;
    const document = await this.bootstrapDocument(clip);
    const hash = await hashDocument(document, DIGEST);
    try {
      return await this.revisions.create({
        tenantUserId: userId,
        clipId: clip.clipId,
        revision: 0,
        hash,
        document,
        idempotencyKey: null,
        createdBy: null,
      });
    } catch (e) {
      const mapped = this.mapPersistenceError(e);
      if (mapped instanceof V1ApiException && mapped.code === "REVISION_CONFLICT") {
        const raced = (await this.revisions.findByClip(clip.clipId, userId)).find((x) => x.revision === 0);
        if (raced !== undefined) return raced;
      }
      throw mapped;
    }
  }

  /**
   * Derive the first editable document from the clip's source MediaAsset.
   * Crop is a centered 9:16 rectangle derived from the probed dimensions,
   * quantized to the shared 4-dp grid; the segment spans [0, min(90 s, dur)].
   */
  private async bootstrapDocument(clip: V1ClipOwner): Promise<EditDocumentV1> {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { projectId: clip.projectId, kind: "source" },
      orderBy: { createdAt: "asc" },
    });
    if (asset === null) {
      throw new V1ApiException("SOURCE_MEDIA_UNAVAILABLE", "No source media is prepared for this clip.");
    }
    const probe = probeFromAsset(asset.probeJson);
    const { width: w, height: h } = probe;
    const target = 9 / 16;
    const sourceAspect = w / h;
    let cropW: number;
    let cropH: number;
    if (sourceAspect >= target) {
      cropW = target / sourceAspect;
      cropH = 1;
    } else {
      cropW = 1;
      cropH = sourceAspect / target;
    }
    const grid = (v: number): number => Math.round(v * 10_000) / 10_000;
    const crop = { x: grid((1 - cropW) / 2), y: grid((1 - cropH) / 2), width: grid(cropW), height: grid(cropH) };
    const duration = Math.min(90_000, probe.durationMs);

    const raw = {
      schemaVersion: "1",
      timebase: "ms",
      source: {
        assetId: asset.id,
        sha256: asset.sha256,
        durationMs: probe.durationMs,
        width: w,
        height: h,
        fps: probe.fps,
        rotation: probe.rotation,
        sampleAspectRatio: probe.sar,
        pixelFormat: probe.pixelFormat,
        variableFrameRate: false,
        hasAudio: probe.hasAudio,
        audioSampleRate: probe.hasAudio ? probe.audioSampleRate : null,
        audioChannels: probe.hasAudio ? probe.audioChannels : null,
      },
      output: { profileId: DEFAULT_PROFILE_ID, profileVersion: 1 },
      video: {
        segments: [{
          id: "seg-1",
          sourceStartMs: 0,
          sourceEndMs: duration,
          durationMs: duration,
          timelineStartMs: 0,
        }],
        crop,
      },
      audio: probe.hasAudio
        ? { kind: "source", sourceAssetId: asset.id, gainDb: 0, muted: false }
        : { kind: "none" },
      captions: {
        defaultStyleId: "style-default",
        styles: [{
          id: "style-default",
          fontFamilyKey: "inter",
          fontSizePx: 64,
          bold: false,
          italic: false,
          primaryColor: "#FFFFFF",
          outlineColor: "#000000",
          outlineWidthPx: 4,
          alignment: "bottom-center",
          maxLineChars: 32,
        }],
        cues: [],
      },
      metadata: {},
    };
    const parsed = parseEditDocument(raw);
    if (!parsed.ok) {
      throw new V1ApiException("DOCUMENT_INVALID", `Bootstrapped document failed validation: ${parsed.error.code}.`);
    }
    return parsed.value;
  }

  private mapPersistenceError(e: unknown): V1ApiException {
    if (e instanceof V1ApiException) return e;
    if (e instanceof PersistenceError) {
      const map: Partial<Record<PersistenceError["code"], V1ProblemCode>> = {
        REVISION_CONFLICT: "REVISION_CONFLICT",
        IDEMPOTENCY_KEY_CONFLICT: "IDEMPOTENCY_KEY_CONFLICT",
        EDIT_HISTORY_REQUIRES_RETENTION: "EDIT_HISTORY_REQUIRES_RETENTION",
        DOCUMENT_HASH_COLLISION: "DOCUMENT_HASH_COLLISION",
        SOURCE_MEDIA_UNAVAILABLE: "SOURCE_MEDIA_UNAVAILABLE",
        EDIT_DOCUMENT_INVALID: "DOCUMENT_INVALID",
      };
      return new V1ApiException(map[e.code] ?? "INTERNAL", e.message);
    }
    this.logger.error("v1 unexpected persistence error", e instanceof Error ? e.stack : String(e));
    return new V1ApiException("INTERNAL", "Internal server error.");
  }

  private commandErrorCode(code: string): V1ProblemCode {
    switch (code) {
      case "INVALID_COMMAND":
      case "INVALID_COMMAND_BATCH":
      case "DOCUMENT_INVALID":
      case "DOCUMENT_LIMIT_EXCEEDED":
      case "DOCUMENT_EXCEEDS_MAX_DURATION":
      case "CAPTION_CUES_OVERLAP":
      case "EMPTY_CAPTION_TEXT":
      case "CROP_ASPECT_MISMATCH":
        return code;
      default:
        return "DOCUMENT_INVALID";
    }
  }
}

/** Worker error code → closed API code (never returned verbatim). */
function mapWorkerErrorCode(code: string): V1ProblemCode {
  switch (code) {
    case "ASSET_MISSING":
      return "SOURCE_MEDIA_UNAVAILABLE";
    case "PROFILE_MISMATCH":
    case "UNSUPPORTED_FEATURE":
      return "DOCUMENT_INVALID";
    case "CROP_ASPECT_MISMATCH":
      return "CROP_ASPECT_MISMATCH";
    default:
      return "INTERNAL";
  }
}
