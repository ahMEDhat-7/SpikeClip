/**
 * M1-08 render processor — the one place a `RenderJob` becomes media
 * (`EDIT-DOCUMENT.md` §6.3, §7.3, §8.2/§8.3, §9, §11, §14.1; decisions
 * D-R01…D-R10).
 *
 * Pipeline (every step fails CLOSED onto the closed §14.1 `errorCode`
 * enum — D-R02 classification, documented for TECH-09):
 *   1. claim the lease (§11.3 CAS on `(id, leaseExpiresAt, attempt)` —
 *      null = not claimable: terminal, lease held elsewhere, or the
 *      expired-lease reclaim already settled this row);
 *   2. `rendererVersion` parity vs the job's persisted value (§8.2: a
 *      changed render runtime never rewrites an immutable output key);
 *   3. revision read + READ-TIME hash re-verification (§6.3) then
 *      `parseEditDocument` (the ONLY document validation entry, §1.2);
 *   4. profile identity: published profile for `(profileId,
 *      profileVersion)` + `computeProfileHash` vs the job `profileHash`;
 *   5. source asset (worker-context read; kind must be `source`);
 *   6. per-job temp dir (`mkdtemp`): source materialization through the
 *      storage port, §10.3 ASS via the shared `writeAss` (registered
 *      fonts only, D-009 — no substitution, no fc-cache);
 *   7. shared `compile()` → typed argv (never re-built or rewritten);
 *   8. DB-backed global slot (D-R03, dedicated connection) →
 *      `executeRender` under the §11.3 lease control loop
 *      (heartbeat 15 s / TTL 60 s, cooperative cancel,
 *      SIGTERM → grace → SIGKILL);
 *   9. output hash → M1-09 QA gate (§12: `runQa` over the rendered file,
 *      inline `recordQa`; QA `fail` ⇒ terminal `failed`, never
 *      `completed` — I-24) → `stageAndCommit` (§7.3 staged write;
 *      §9.3 immutable storage key; artifact link via CAS `artifactId IS
 *      NULL`) → terminal `complete` CAS (progress 100 only here — X-03;
 *      `completed_with_warnings` when QA outcome is `pass_with_warnings`
 *      — §12.3).
 *
 * Failure handling (D-R02): validation/compile/font/profile/missing
 * asset → terminal, never retried; clean non-zero FFmpeg exit → terminal
 * `EXEC_FAILED`; timeout, spawn failure re-run and external-signal kill
 * → transient (bounded by `maxAttempts`); cancellation → terminal
 * `cancelled`, NEVER a retry; slot-busy → reclaim to `queued` WITHOUT
 * consuming an attempt + delayed re-enqueue; lease loss → the reclaimer
 * owns the row, this worker writes nothing further.
 *
 * Nothing here runs inside an HTTP request: this is only the processor
 * of the `render` BullMQ queue (in-process concurrency 1, OD-4).
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { Logger } from "@nestjs/common";
import {
  buildOutputKey,
  compile,
  computeProfileHash,
  getPublishedProfile,
  hashDocument,
  parseEditDocument,
  totalDurationMs,
  writeAss,
  type DigestPort,
  type EditDocumentV1,
  type RenderProfile,
} from "@spikeclip/shared";
import type {
  EditRevisionRepository,
  MediaAssetRepository,
  RenderJobRepository,
} from "../../domain/repositories/edit-document.repositories";
import type { RenderJobErrorCode } from "../../domain/repositories/edit-document-records";
import type { StagedMediaAssetService } from "../database/edit-document/staged-media-asset.service";
import type { StorageService } from "../storage/storage.interface";
import { PersistenceError } from "../../domain/errors/persistence-error";
import { RenderLeaseService } from "./render-lease.service";
import {
  computeCueGeometry,
  mapQaOutcome,
  runQa,
  type QaReport,
} from "./qa/qa";
import { executeRender, type ExecuteOutcome } from "./render-executor.service";
import { RenderGlobalSlot, SLOT_BUSY } from "./global-render-slot.service";
import { FontAssetError, getRendererVersion, verifyBundledFonts } from "./renderer-fingerprint";
import type { RenderPolicy } from "./render-config";

// Server-side digest port (node:crypto SHA-256) — same pattern the
// persistence layer uses for revision/profile hash verification (M1-05).
function nodeSha256(utf8: Uint8Array): Uint8Array {
  return new Uint8Array(createHash("sha256").update(utf8).digest());
}
const serverDigest: DigestPort = (utf8) => nodeSha256(utf8);

/** §11.2 exact dedupe key (server-derived; never from client input). */
export function renderDedupeKey(
  clipId: string,
  revisionHash: string,
  profileId: string,
  profileVersion: number,
  profileHash: string,
  rendererVersion: string,
): string {
  return `render:${clipId}:${revisionHash}:${profileId}:${profileVersion}:${profileHash}:${rendererVersion}`;
}

export interface RenderWorkerDeps {
  readonly jobs: RenderJobRepository;
  readonly revisions: EditRevisionRepository;
  readonly mediaAssets: MediaAssetRepository;
  readonly staged: StagedMediaAssetService;
  readonly storage: StorageService;
  readonly policy: RenderPolicy;
  /** Cross-replica slot on its DEDICATED DB connection (D-R03). */
  readonly slot: RenderGlobalSlot;
  /** Re-enqueue after a slot-busy reclaim (the worker owns the queue handle). */
  readonly requeue: (jobId: string, delayMs: number) => Promise<void>;
  /** Process-stable worker identity: `hostname.pid.uuid`. */
  readonly workerId: string;
}

export type RenderProcessorResult =
  | "completed"
  | "failed_terminal"
  | "requeued"
  | "cancelled"
  | "no_claim";

const MSG = {
  RENDER_RUNTIME_CHANGED: "Render runtime changed since job creation; job is terminal (a new runtime requires a new job).",
  PROFILE_NOT_PUBLISHED: "Render profile is not published at the requested version.",
  PROFILE_HASH_MISMATCH: "Stored profile hash does not match the published profile.",
  REVISION_MISSING: "Edit revision is not readable by the render worker.",
  REVISION_HASH_MISMATCH: "Stored revision hash does not match the document content (read-time check).",
  DOCUMENT_INVALID: "Edit document failed re-validation at read time.",
  SOURCE_ASSET_MISSING: "Source media asset is not available for rendering.",
  SOURCE_ASSET_KIND: "Source media asset is not of kind 'source'.",
  SOURCE_DOWNLOAD_FAILED: "Source media asset could not be materialized from storage.",
  ASS_SERIALIZATION: "Caption ASS serialization failed.",
  OUTPUT_KEY_INVALID: "Render output key segments failed validation.",
  CLIP_PROJECT_UNRESOLVED: "Clip project is not resolvable for the output key.",
  STAGED_COMMIT_FAILED: "Staged artifact commit failed.",
} as const;

interface Failure {
  readonly code: RenderJobErrorCode;
  readonly message: string;
  readonly transient: boolean;
}

/**
 * §11.3 backoff base: 2 s then 8 s, ±20 % jitter, cap 60 s, no retry
 * after the third failure (`maxAttempts`). Index = attempt spent (1-based
 * at claim time) - 1, so attempt 1 → 2 s, attempt 2 → 8 s.
 */
const RETRY_BASE_MS = [2_000, 8_000] as const;
const RETRY_JITTER = 0.2;
const RETRY_CAP_MS = 60_000;

export function retryDelayMs(attemptSpent: number): number {
  const base = RETRY_BASE_MS[Math.min(Math.max(attemptSpent - 1, 0), RETRY_BASE_MS.length - 1)];
  const jittered = base * (1 - RETRY_JITTER + Math.random() * 2 * RETRY_JITTER);
  return Math.min(Math.round(jittered), RETRY_CAP_MS);
}

/**
 * Process one `RenderJob` delivery (one BullMQ job = one row).
 * Returns a classified outcome; classified render failures NEVER throw —
 * only unclassified infrastructure faults propagate (the caller's catch
 * reclaims the row to `queued` with attempt + 1, the §11.3 infra class).
 */
export async function processRenderJob(
  jobId: string,
  deps: RenderWorkerDeps,
): Promise<RenderProcessorResult> {
  const { policy } = deps;

  // D-R03 order: the DB-backed GLOBAL slot is acquired BEFORE the
  // per-job lease is claimed, so the lease TTL never ticks down during
  // the slot wait and a busy slot touches the row not at all.
  const slotResult = await deps.slot.runExclusively(() => processClaimedRender(jobId, deps));
  if (slotResult === SLOT_BUSY) {
    // The row stayed `queued` with its original `attempt` (nothing was
    // claimed): delayed re-enqueue, no attempt consumed (backpressure).
    await deps.requeue(jobId, policy.slotBusyDelayMs);
    return "requeued";
  }
  return slotResult.value;
}

async function processClaimedRender(
  jobId: string,
  deps: RenderWorkerDeps,
): Promise<RenderProcessorResult> {
  const { jobs, policy } = deps;
  const logger = new Logger("RenderProcessor");

  // 1. Claim the lease (§11.3 CAS). null = not claimable: terminal row,
  //    a live foreign lease, or the expired-lease reclaim that already
  //    settled this row. A redelivery must not touch the row again.
  const claimed = await jobs.claim(jobId, deps.workerId, new Date(), policy.leaseTtlMs);
  if (claimed === null) return "no_claim";

  // Queued-cancel race (§11.3): `requestCancel` on a `queued` row
  // terminalises it immediately, but a concurrent `claim` CAS (above) can
  // still win the row if it read the pre-cancel state. Honour the cancel
  // here — the only write left is the `cancelRequestedAt` set by
  // `requestCancel` while the row was `queued`.
  if (claimed.cancelRequestedAt !== null) {
    const ok = await jobs.markCancelled(jobId, deps.workerId, new Date());
    return ok ? "cancelled" : "no_claim";
  }

  const lease = new RenderLeaseService(jobs, policy, jobId, deps.workerId);
  lease.start();

  let tempDir: string | null = null;
  try {
    // 2. Renderer parity (§8.2). The job's dedupe key and output key
    //    embed the CREATING runtime's fingerprint; a different runtime
    //    must never write under them (terminal, D-R05).
    let rendererVersion: string;
    try {
      rendererVersion = await getRendererVersion(policy.ffmpegPath);
    } catch {
      // Probe failure = infra fault (transient): the process must be
      // able to render at all; retry once the environment is fixed.
      return await finishTerminal(deps, jobId, {
        code: "INTERNAL",
        message: "Renderer probe failed; the job fails closed.",
        transient: true,
      });
    }
    if (rendererVersion !== claimed.rendererVersion) {
      return await finishTerminal(deps, jobId, {
        code: "INTERNAL",
        message: MSG.RENDER_RUNTIME_CHANGED,
        transient: false,
      });
    }

    // 3. Revision read + read-time hash re-verification (§6.3) + parse.
    const revision = await deps.revisions.findForWorker(claimed.editRevisionId);
    if (revision === null || revision.clipId !== claimed.clipId) {
      return await finishTerminal(deps, jobId, {
        code: "INTERNAL",
        message: MSG.REVISION_MISSING,
        transient: false,
      });
    }
    let recomputedHash: string;
    try {
      recomputedHash = await hashDocument(revision.document, serverDigest);
    } catch {
      return await finishTerminal(deps, jobId, {
        code: "INTERNAL",
        message: MSG.REVISION_HASH_MISMATCH,
        transient: false,
      });
    }
    if (recomputedHash !== revision.hash) {
      // SECURITY RELEVANT: the stored canonical hash no longer matches
      // the stored document bytes. Never render; fail closed (D4).
      logger.error(
        `Revision ${revision.id} hash mismatch at read time — refusing to render (security event)`,
      );
      return await finishTerminal(deps, jobId, {
        code: "INTERNAL",
        message: MSG.REVISION_HASH_MISMATCH,
        transient: false,
      });
    }

    const parsed = parseEditDocument(revision.document);
    if (!parsed.ok) {
      return await finishTerminal(deps, jobId, {
        code: "INTERNAL",
        message: MSG.DOCUMENT_INVALID,
        transient: false,
      });
    }
    const doc: EditDocumentV1 = parsed.value;

    // 4. Profile identity (published registry + hash) vs the job row.
    const profile = getPublishedProfile(claimed.profileId, claimed.profileVersion);
    if (profile === null) {
      return await finishTerminal(deps, jobId, {
        code: "PROFILE_MISMATCH",
        message: MSG.PROFILE_NOT_PUBLISHED,
        transient: false,
      });
    }
    let profileHash: string;
    try {
      profileHash = await computeProfileHash(profile, serverDigest);
    } catch {
      return await finishTerminal(deps, jobId, {
        code: "PROFILE_MISMATCH",
        message: MSG.PROFILE_HASH_MISMATCH,
        transient: false,
      });
    }
    if (profileHash !== claimed.profileHash) {
      return await finishTerminal(deps, jobId, {
        code: "PROFILE_MISMATCH",
        message: MSG.PROFILE_HASH_MISMATCH,
        transient: false,
      });
    }

    // 5. Source asset (worker-context read; kind must be "source").
    const source = await deps.mediaAssets.findInternalById(doc.source.assetId);
    if (source === null) {
      return await finishTerminal(deps, jobId, {
        code: "ASSET_MISSING",
        message: MSG.SOURCE_ASSET_MISSING,
        transient: false,
      });
    }
    if (source.kind !== "source") {
      return await finishTerminal(deps, jobId, {
        code: "ASSET_MISSING",
        message: MSG.SOURCE_ASSET_KIND,
        transient: false,
      });
    }

    // 6. Per-job temp dir; materialize source; write ASS (§10.3).
    // `mkdtemp` requires its parent to exist — create the deployment
    // temp root idempotently (first run on a fresh host would fail
    // closed otherwise).
    await mkdir(policy.tempRoot, { recursive: true });
    const workDir = await mkdtemp(join(policy.tempRoot, `job-${claimed.id}-`));
    tempDir = workDir;
    const sourcePath = join(workDir, "source-input");
    try {
      const stream = await deps.storage.createReadStream(source.storageKey);
      await writeStreamToFile(stream, sourcePath);
    } catch {
      return await finishTerminal(deps, jobId, {
        code: "ASSET_MISSING",
        message: MSG.SOURCE_DOWNLOAD_FAILED,
        // Storage/network I/O failure = transient retry class (§11.3).
        transient: true,
      });
    }

    const hasCaptions = doc.captions.cues.length > 0;
    let assFilePath = "";
    if (hasCaptions) {
      assFilePath = join(workDir, "captions.ass");
      try {
        const ass = writeAss(doc.captions.cues, doc.captions.styles, profile);
        await writeFile(assFilePath, ass, "utf8");
      } catch {
        return await finishTerminal(deps, jobId, {
          code: "INTERNAL",
          message: MSG.ASS_SERIALIZATION,
          transient: false,
        });
      }
    }

    // 7. Compile (§8.3) — a compile failure is TERMINAL (validation is
    //    never retried; D-R02). The argv is never rebuilt or rewritten.
    const compiled = compile(doc, profile, {
      ffmpegPath: policy.ffmpegPath,
      ffprobePath: policy.ffprobePath,
      sourcePath,
      assFilePath,
      fontsDir: policy.fontsDir,
      tempDir: workDir,
    });
    if (!compiled.ok) {
      return await finishTerminal(deps, jobId, {
        code: mapCompileCode(compiled.code),
        message: compiled.message,
        transient: false,
      });
    }

    // 8. Execute under the §11.3 lease control loop. The DB-backed
    //    cross-replica global slot (D-R03) is already held by the outer
    //    `processRenderJob` wrapper for the duration of this callback.
    // Font verification for caption renders (D-R09): before spawn; a
    //    mismatch is ASSET_MISSING terminal, never a substitution.
    if (hasCaptions) {
      try {
        await verifyBundledFonts(policy.fontsDir);
      } catch (e) {
        if (e instanceof FontAssetError) {
          return await finishTerminal(deps, jobId, {
            code: "ASSET_MISSING",
            message: `Bundled font ${e.file} failed verification`,
            transient: false,
          });
        }
        throw e;
      }
    }

    const outcome = await executeRender({
      argv: compiled.argv,
      outputPath: join(workDir, "render.mp4"),
      totalDurationMs: totalDurationMs(doc),
      timeoutMs: policy.execTimeoutMs,
      sigtermGraceMs: policy.sigtermGraceMs,
      pollMs: policy.cancelPollMs,
      hooks: {
        shouldAbort: () => {
          const s = lease.signal();
          return s === "cancelled" ? "cancel" : s === "lost" ? "lost" : "none";
        },
        onProgress: (pct) => {
          // Monotonic CAS in the repo; a lost lease makes it a no-op.
          void jobs.updateProgress(claimed.id, deps.workerId, pct);
        },
        onStderrLine: (line) => logger.debug(`[ffmpeg] ${line}`),
      },
    });

    switch (outcome.kind) {
      case "aborted":
        if (outcome.reason === "cancel") {
          // Cooperative cancel (§11.3): terminal `cancelled` only after
          // the child is stopped (it is) and NEVER a retry.
          const ok = await jobs.markCancelled(claimed.id, deps.workerId, new Date());
          return ok ? "cancelled" : "no_claim";
        }
        // "lost": the expired-lease reclaim already settled this row
        // (queued + attempt + 1, or terminal `interrupted` when the
        // budget is spent) inside the claim CAS. Nothing to write.
        return "no_claim";
      case "timeout":
        return await finishTerminal(deps, jobId, {
          code: "TIMEOUT",
          message: "FFmpeg execution exceeded the execution timeout.",
          transient: true,
        });
      case "exec-failed":
        return await finishTerminal(deps, jobId, {
          code: "EXEC_FAILED",
          message: outcome.spawn
            ? "FFmpeg could not be spawned."
            : outcome.bySignal
              ? "FFmpeg was terminated by a signal."
              : `FFmpeg exited with code ${outcome.exitCode}.`,
          // D-R02: spawn failure + clean non-zero exit are deterministic
          // (terminal); a mid-run external signal kill is transient.
          transient: outcome.bySignal,
        });
      case "invalid-output":
        return await finishTerminal(deps, jobId, {
          code: "EXEC_FAILED",
          message: "FFmpeg exited 0 but produced no valid output file.",
          transient: false,
        });
      case "ok":
        // 9. Success path: QA gate, persist the artifact, terminal CAS.
        return await completeRender(deps, jobId, claimed, workDir, revision.hash, doc, profile, logger);
      default:
        // Exhaustive over ExecuteOutcome — unreachable; fail closed.
        return await finishTerminal(deps, jobId, {
          code: "INTERNAL",
          message: "Unrecognized executor outcome.",
          transient: true,
        });
    }
  } finally {
    lease.stop();
    if (tempDir !== null) {
      // §11.3: partial/temp files removed after the child is stopped.
      try {
        await rm(tempDir, { recursive: true, force: true });
      } catch {
        // best-effort; the OS reclaims the remainder on restart.
      }
    }
  }
}

/**
 * Failure write through the §11.3 worker CAS (result null = the reclaimer
 * now owns the row; this worker wrote nothing). When the DB transitions
 * the row to `queued` (transient + attempts remaining) the worker MUST
 * re-enqueue it itself — BullMQ native `attempts` are deliberately
 * disabled (the row's `attempt` column is the single retry budget, §11.3
 * backoff 2 s/8 s ±20 % jitter, cap 60 s, no retry after the third
 * failure).
 */
async function finishTerminal(
  deps: RenderWorkerDeps,
  jobId: string,
  failure: Failure,
): Promise<RenderProcessorResult> {
  const result = await deps.jobs.fail(jobId, deps.workerId, failure, new Date());
  if (result === null) return "no_claim";
  if (result === "requeued") {
    const requeued = await deps.jobs.findForWorker(jobId);
    // `fail()` incremented `attempt` (claim attempt + 1), so the attempt
    // SPENT at claim time — the §11.3 backoff index (1 → 2 s, 2 → 8 s) —
    // is `attempt - 1`. Passing the post-increment value would delay both
    // retries by 8 s and never exercise the 2 s step.
    const attemptSpent = Math.max((requeued?.attempt ?? 2) - 1, 1);
    await deps.requeue(jobId, retryDelayMs(attemptSpent));
    return "requeued";
  }
  return "failed_terminal";
}

/**
 * Shared compile codes are the same closed strings as the §14.1 persisted
 * worker enum on M1 — the switch keeps the boundary explicit and fails
 * closed on any future drift.
 */
function mapCompileCode(code: string): RenderJobErrorCode {
  switch (code) {
    case "ASSET_MISSING":
    case "PROFILE_MISMATCH":
    case "CROP_ASPECT_MISMATCH":
    case "UNSUPPORTED_FEATURE":
    case "EXEC_FAILED":
    case "TIMEOUT":
    case "INTERNAL":
      return code;
    default:
      return "INTERNAL";
  }
}

/**
 * Success path (§11.2 / §7.3 / §9.3 / D5 / §12 M1-09): hash the output,
 * run the M1 QA gate (C-13/C-14 — QA `fail` ⇒ terminal `failed`, never
 * `completed`; `pass_with_warnings` ⇒ `completed_with_warnings`), stage it
 * under the immutable §9.3 key (the artifact link CAS lives inside
 * `stageAndCommit`), then the terminal `complete` CAS. `progress = 100`
 * is written ONLY by the `complete` CAS (X-03 — never invented).
 */
async function completeRender(
  deps: RenderWorkerDeps,
  jobId: string,
  claimed: {
    id: string;
    clipId: string;
    profileId: string;
    profileVersion: number;
    rendererVersion: string;
    profileHash: string;
  },
  tempDir: string,
  revisionHash: string,
  doc: EditDocumentV1,
  profile: RenderProfile,
  logger: Logger,
): Promise<RenderProcessorResult> {
  const outputPath = join(tempDir, "render.mp4");
  let info;
  try {
    info = await stat(outputPath);
  } catch {
    // The executor already validated the file; a race loss here is an
    // infra-level anomaly (transient — the temp dir is still present).
    return await finishTerminal(deps, jobId, {
      code: "EXEC_FAILED",
      message: "Rendered output file is missing.",
      transient: true,
    });
  }
  if (!info.isFile() || info.size <= 0) {
    return await finishTerminal(deps, jobId, {
      code: "EXEC_FAILED",
      message: "Rendered output file is empty.",
      transient: false,
    });
  }
  const content = await readFile(outputPath);
  const mediaSha256 = createHash("sha256").update(content).digest("hex");

  // §9.3 immutable output key. `projectId` is the OWNING project (the
  // job's clip belongs to exactly one project — restricted FK).
  const projectId = await deps.jobs.findProjectIdForWorker(claimed.clipId);
  if (projectId === null) {
    return await finishTerminal(deps, jobId, {
      code: "INTERNAL",
      message: MSG.CLIP_PROJECT_UNRESOLVED,
      transient: false,
    });
  }
  const keyResult = buildOutputKey({
    projectId,
    clipId: claimed.clipId,
    revisionHash,
    profileId: claimed.profileId,
    profileVersion: claimed.profileVersion,
    rendererVersion: claimed.rendererVersion,
  });
  if (!keyResult.ok) {
    return await finishTerminal(deps, jobId, {
      code: "INTERNAL",
      message: MSG.OUTPUT_KEY_INVALID,
      transient: false,
    });
  }

  // D5 ArtifactManifest: { type:"render", version:1, mediaSha256, payload:null }
  const manifest = { type: "render" as const, version: 1, mediaSha256, payload: null as null };
  let artifactHash: string;
  try {
    artifactHash = await hashDocument(manifest, serverDigest);
  } catch {
    return await finishTerminal(deps, jobId, {
      code: "INTERNAL",
      message: "Artifact manifest hashing failed.",
      transient: false,
    });
  }

  // M1-09 QA gate (§12, C-13/C-14): probe the rendered file with the
  // deployment ffprobe; the compiled-plan cue geometry comes from the
  // parsed document (same wrap/geometry the ASS used). QA `fail` is a
  // TERMINAL failure — never retried, never `completed` (I-24). The
  // report is written inline BEFORE staging so a `fail` leaves no
  // artifact behind and a success carries its proof.
  let qaReport: QaReport;
  try {
    const cueGeometry = computeCueGeometry(
      doc.captions.cues,
      doc.captions.styles.map((s) => ({
        id: s.id,
        fontSizePx: s.fontSizePx,
        maxLineChars: s.maxLineChars,
        alignment: s.alignment,
      })),
      { width: profile.width, height: profile.height },
    );
    // S-D D1: sample the longest cue (midpoint) for the pixel/OCR checks.
    const longestCue = doc.captions.cues.reduce(
      (best, cue) =>
        cue.endMs - cue.startMs > best.endMs - best.startMs ? cue : best,
      doc.captions.cues[0],
    );
    const ocrPath = process.env.OCR_PATH;
    qaReport = await runQa({
      outputPath,
      ffprobePath: deps.policy.ffprobePath,
      ffmpegPath: deps.policy.ffmpegPath,
      ...(ocrPath !== undefined && ocrPath !== "" ? { ocrPath } : {}),
      ...(ocrPath !== undefined && ocrPath !== ""
        ? { ocrLang: process.env.OCR_LANG && process.env.OCR_LANG !== "" ? process.env.OCR_LANG : "eng" }
        : {}),
      artifactHash,
      profileHash: claimed.profileHash,
      profile: {
        width: profile.width,
        height: profile.height,
        fps: profile.fps,
        totalDurationMs: totalDurationMs(doc),
        captionSafeArea: profile.safeArea.caption,
      },
      captionPlan: {
        expectedCueCount: doc.captions.cues.length,
        cueGeometry,
        sampleTimeMs:
          longestCue !== undefined
            ? Math.floor((longestCue.startMs + longestCue.endMs) / 2)
            : null,
        ...(longestCue !== undefined ? { sampleText: longestCue.text } : {}),
      },
      timeoutMs: 120_000,
    });
  } catch {
    // A probe crash is not a media defect (the file already exists);
    // retry once the tooling recovers. Terminal-on-third-attempt via the
    // normal §11.3 budget.
    return await finishTerminal(deps, jobId, {
      code: "INTERNAL",
      message: "QA ffprobe execution failed.",
      transient: true,
    });
  }

  const qaRecorded = await deps.jobs.recordQa(claimed.id, deps.workerId, qaReport.outcome, qaReport, new Date());
  if (!qaRecorded) {
    // The lease was lost (reclaimer owns the row): this worker writes
    // nothing further.
    return "no_claim";
  }
  if (qaReport.outcome === "fail") {
    const firstFail = qaReport.checks.find((c) => c.status === "fail");
    logger.warn(`QA fail on job ${claimed.id}: ${firstFail?.checkId ?? "unknown"} — ${firstFail?.message ?? "see qaReport"}`);
    return await finishTerminal(deps, jobId, {
      code: "EXEC_FAILED",
      message: `QA blocking check failed: ${firstFail?.checkId ?? "unknown"}.`,
      transient: false,
    });
  }

  try {
    await deps.staged.stageAndCommit({
      content,
      contentType: "video/mp4",
      sha256: mediaSha256,
      bytes: String(content.byteLength),
      kind: "render",
      projectId,
      storageKey: keyResult.key,
      linkJobId: claimed.id,
      artifact: { type: "render", version: 1, hash: artifactHash, payload: null },
    });
  } catch (e) {
    // Lost artifact-link CAS (a concurrent completion attempt won) or an
    // infra fault: the staged object is compensated inside
    // `stageAndCommit`. The dedupe conflict is terminal (the other
    // attempt owns exactly one artifact); anything else is transient.
    const dedupe = e instanceof PersistenceError && e.code === "RENDER_JOB_DEDUPE_CONFLICT";
    return await finishTerminal(deps, jobId, {
      code: "INTERNAL",
      message: dedupe ? "Artifact link CAS lost to a concurrent completion." : MSG.STAGED_COMMIT_FAILED,
      transient: !dedupe,
    });
  }
  // C-14: the QA outcome deterministically selects the terminal status.
  // Only `pass` / `pass_with_warnings` reach here (a `fail` returned
  // terminal above) — mapQaOutcome is null only for the rejected fail
  // branch, which cannot arrive.
  const status = mapQaOutcome(qaReport);
  if (status === null) {
    // Unreachable fail-closed guard (a QA fail already terminated the
    // job above); treat as an infra anomaly if it is ever observed.
    return await finishTerminal(deps, jobId, {
      code: "INTERNAL",
      message: "QA outcome did not map to a terminal render status.",
      transient: false,
    });
  }
  const done = await deps.jobs.complete(claimed.id, deps.workerId, status, new Date());
  if (!done) {
    // The other attempt's `complete` CAS already terminated the row.
    // The row's artifact link is settled by whichever `stageAndCommit`
    // CAS won; nothing else to do.
    return "no_claim";
  }
  return "completed";
}

async function writeStreamToFile(stream: Readable, destPath: string): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  await writeFile(destPath, Buffer.concat(chunks));
}
