/**
 * M1-08 / TECH-09 two-replica test harness (test-only file).
 *
 * Spawned as a SECOND worker process by `render-tech09-cap.spec.ts` to
 * prove the DB-backed global render slot caps concurrent renders ACROSS
 * PROCESS BOUNDARIES (`TECH-09`: "Run two worker processes against one
 * Postgres; assert only one render executes at a time").
 *
 * The harness loads the deployment policy from the env set by the parent
 * (short timeouts + a labelled CONTAINER_IMAGE_DIGEST dev marker), opens
 * ITS OWN `PrismaClient` instances (independent pools — exactly like the
 * real worker's function wiring, D-R06), and runs
 * `processRenderJob(jobId, deps)` for every job id in
 * `RENDER_HARNESS_JOB_IDS` (comma-separated), with bounded re-delivery
 * to mirror the BullMQ loop.
 *
 * Evidence (JSON lines appended to `RENDER_HARNESS_EVIDENCE_FILE`):
 *  - `started` / `done` lifecycle markers;
 *  - one `job` line per delivery `{jobId, result, workerId, startedAt, endedAt}`;
 *  - `pg_locks` lines (every 250 ms by default, overridable with
 *    `RENDER_HARNESS_SAMPLE_MS`) with the granted-count of the slot's
 *    advisory key family — the parent asserts it never exceeds 1. A short
 *    interval is needed so a fast render still yields a HELD sample.
 *
 * Storage is the SHARED DISK directory (`CLIPS_DIR`, set by the parent),
 * so both replicas materialize the same source assets independently.
 */
import { appendFileSync } from "node:fs";
import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import type { PrismaService } from "../database/prisma.service";
import { PrismaRenderJobRepository } from "../database/edit-document/prisma-render-job.repository";
import { PrismaEditRevisionRepository } from "../database/edit-document/prisma-edit-revision.repository";
import { PrismaMediaAssetRepository } from "../database/edit-document/prisma-media-asset.repository";
import { PrismaArtifactRepository } from "../database/edit-document/prisma-artifact.repository";
import { StagedMediaAssetService } from "../database/edit-document/staged-media-asset.service";
import { LocalStorageService } from "../storage/local-storage.service";
import { loadRenderPolicy } from "./render-config";
import { RenderGlobalSlot } from "./global-render-slot.service";
import { processRenderJob, type RenderWorkerDeps } from "./render-processor";

/** Bounded re-delivery per job — mirrors BullMQ's single-delivery + requeue. */
const MAX_DELIVERIES_PER_JOB = 4;

function requireEnv(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === "") throw new Error(`harness env ${name} must be set by the parent`);
  return v;
}

async function main(): Promise<void> {
  const jobIds = requireEnv("RENDER_HARNESS_JOB_IDS")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const evidenceFile = requireEnv("RENDER_HARNESS_EVIDENCE_FILE");
  requireEnv("CONTAINER_IMAGE_DIGEST");
  requireEnv("CLIPS_DIR");

  const policy = loadRenderPolicy();
  if (policy.slotDatabaseUrl === null) throw new Error("harness: slotDatabaseUrl missing");

  // Dedicated slot pool (D-R03 connection isolation) + a separate shared
  // pool for CAS reads/writes — two independent connections, never one.
  const slotClient = new PrismaClient({ datasources: { db: { url: policy.slotDatabaseUrl } } });
  const shared = new PrismaClient({
    datasources: { db: { url: process.env.DATABASE_URL as string } },
  });
  const svc = shared as unknown as PrismaService;

  const jobs = new PrismaRenderJobRepository(svc);
  const revisions = new PrismaEditRevisionRepository(svc);
  const mediaAssets = new PrismaMediaAssetRepository(svc);
  const artifacts = new PrismaArtifactRepository(svc);
  // Disk-backed, SHARED with the parent process (same CLIPS_DIR) — both
  // replicas independently materialize the same source object.
  const storage = new LocalStorageService();
  const staged = new StagedMediaAssetService(svc, storage, mediaAssets, artifacts);
  const slot = new RenderGlobalSlot(slotClient, policy);
  const workerId = `${hostname()}.harness.${process.pid}.${randomUUID().slice(0, 6)}`;
  console.log(`[harness] pid=${process.pid} workerId=${workerId} slotKey=${policy.globalSlotKey}`);

  const emit = (obj: Record<string, unknown>): void => {
    appendFileSync(evidenceFile, JSON.stringify({ pid: process.pid, workerId, at: new Date().toISOString(), ...obj }) + "\n");
  };
  emit({ event: "started", jobIds });

  // pg_locks sampling: granted advisory locks on the slot key family. The
  // parent asserts this never exceeds globalCap (1) across BOTH processes'
  // samples (each process samples the same DB). 250 ms makes a HELD sample
  // observable even when both short renders finish quickly.
  const stopSampler = setInterval(() => {
    void (async () => {
      try {
        const keys = Array.from({ length: policy.globalCap }, (_, i) => policy.globalSlotKey + i);
        // Advisory xact locks taken via the SINGLE-arg bigint form
        // (`pg_try_advisory_xact_lock(key)`) are stored as
        // classid = high 32 bits (= 0 for our 4-byte keys) and
        // objid = low 32 bits (= the key). Verified empirically against
        // pg_locks before pinning this predicate.
        const rows = await shared.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_locks
          WHERE locktype = 'advisory' AND classid = 0
            AND objid = ANY(${keys}) AND granted`;
        emit({ event: "pg_locks", held: rows[0]?.n ?? 0 });
      } catch {
        // evidence-only: never disturb the render path
      }
    })();
  }, Number(process.env.RENDER_HARNESS_SAMPLE_MS ?? "250"));
  stopSampler.unref?.();

  const deps: RenderWorkerDeps = {
    jobs,
    revisions,
    mediaAssets,
    staged,
    storage,
    policy,
    slot,
    // Re-deliver with the §11.3 backoff delay (bounded loop above) — the
    // same contract the BullMQ worker's `requeue` provides.
    requeue: async (jobId: string, delayMs: number) => {
      await new Promise((r) => setTimeout(r, delayMs));
      emit({ event: "requeued", jobId, delayMs });
    },
    workerId,
  };

  let hardFailures = 0;
  for (const jobId of jobIds) {
    for (let delivery = 1; delivery <= MAX_DELIVERIES_PER_JOB; delivery += 1) {
      const startedAt = Date.now();
      try {
        const result = await processRenderJob(jobId, deps);
        emit({ event: "job", jobId, delivery, result, startedAt, endedAt: Date.now() });
        console.log(`[harness] ${jobId} delivery ${delivery} -> ${result}`);
        // Terminal outcomes end the loop; `requeued` means the processor
        // already scheduled the next attempt (attempt consumed) — re-run
        // it here since this harness has no BullMQ queue.
        if (result === "requeued") continue;
        break;
      } catch (e) {
        hardFailures += 1;
        const message = e instanceof Error ? e.message : String(e);
        emit({ event: "job-fault", jobId, delivery, message, startedAt, endedAt: Date.now() });
        console.error(`[harness] ${jobId} delivery ${delivery} infra fault: ${message}`);
        break;
      }
    }
  }

  clearInterval(stopSampler);
  emit({ event: "done", hardFailures });
  await shared.$disconnect();
  await slotClient.$disconnect();
  process.exit(hardFailures === 0 ? 0 : 1);
}

void main();
