/**
 * C3b — retention sweep (PRD §16 decision record).
 *
 * One pass over `RetentionRecord` rows that are not yet purged:
 *  - source bucket (media + proxies/audio/thumbnails) after `sourceDays`;
 *  - render bucket (rendered clips + export packages) after `renderDays`;
 *  - audit events older than `auditDays` (global, append-only trail).
 *
 * Guarantees:
 *  - Idempotent: purge timestamps are persisted per bucket, so a crashed or
 *    duplicated sweep resumes exactly where it stopped and never double-counts.
 *  - Bounded: at most `batchSize` records per pass, once a day (the queue's
 *    job scheduler), so a large backlog drains without a hot loop.
 *  - Never throws for one bad record: a failing record increments `attempts`
 *    with a sanitized (truncated) message and the sweep continues; the next
 *    daily pass retries it.
 *  - Missing objects are success (local `ENOENT` / MinIO `NoSuchKey`): the
 *    goal state is "object gone", however it got there.
 */
import type { StorageService } from "../storage/storage.interface";
import type { RetentionConfig } from "./retention-config";

const DAY_MS = 86_400_000;
const MAX_ERROR_CHARS = 300;

/** The subset of a `RetentionRecord` the sweep decisions need. */
export interface RetentionRecordRow {
  readonly id: string;
  readonly projectId: string;
  readonly deletedAt: Date;
  readonly sourceKeys: readonly string[];
  readonly renderKeys: readonly string[];
  readonly sourcePurgedAt: Date | null;
  readonly renderPurgedAt: Date | null;
}

/** Persistence operations the sweep performs (implemented over Prisma). */
export interface RetentionRepo {
  /** Oldest not-yet-purged records, capped by the sweep batch size. */
  findDue(limit: number): Promise<RetentionRecordRow[]>;
  markSourcePurged(id: string, at: Date): Promise<void>;
  markRenderPurged(id: string, at: Date): Promise<void>;
  markPurged(id: string, at: Date): Promise<void>;
  recordFailure(id: string, message: string): Promise<void>;
  /** Deletes audit events created before `before`; returns the count. */
  purgeAuditEvents(before: Date): Promise<number>;
}

export interface RetentionSweepDeps {
  readonly repo: RetentionRepo;
  readonly storage: Pick<StorageService, "delete">;
  readonly config: RetentionConfig;
  /** Injectable clock (tests); defaults to `Date.now`. */
  readonly now?: () => Date;
  /** Records per pass (default 200). */
  readonly batchSize?: number;
  readonly logger?: { log(message: string): void; warn(message: string): void };
}

export interface RetentionSweepResult {
  recordsProcessed: number;
  keysPurged: number;
  auditEventsPurged: number;
  failures: number;
}

/** Is `deletedAt + days` reached as of `now`? */
export function isRetentionDue(deletedAt: Date, days: number, now: Date): boolean {
  return now.getTime() >= deletedAt.getTime() + days * DAY_MS;
}

/** Truncated, single-line error text safe to persist in `lastError`. */
export function sanitizeRetentionError(error: unknown): string {
  let raw: string;
  if (error instanceof Error) {
    raw = error.message;
  } else if (error === undefined || error === null) {
    raw = "unknown error";
  } else {
    raw = String(error);
  }
  const singleLine = raw.replace(/\s+/g, " ").trim();
  return singleLine.slice(0, MAX_ERROR_CHARS) || "unknown error";
}

/** Already-gone objects are the goal state, not a failure. */
function isMissingObjectError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as Error & { code?: unknown }).code;
  if (code === "ENOENT" || code === "NoSuchKey") return true;
  return error.message.includes("NoSuchKey");
}

async function purgeKeys(
  storage: Pick<StorageService, "delete">,
  keys: readonly string[],
): Promise<void> {
  const failures: string[] = [];
  for (const key of keys) {
    try {
      await storage.delete(key);
    } catch (error) {
      if (!isMissingObjectError(error)) failures.push(sanitizeRetentionError(error));
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `${failures.length} of ${keys.length} objects failed to purge; first error: ${failures[0]}`,
    );
  }
}

/** Run one retention pass. Never throws for record-level failures. */
export async function runRetentionSweep(deps: RetentionSweepDeps): Promise<RetentionSweepResult> {
  const now = deps.now ? deps.now() : new Date();
  const result: RetentionSweepResult = {
    recordsProcessed: 0,
    keysPurged: 0,
    auditEventsPurged: 0,
    failures: 0,
  };

  const records = await deps.repo.findDue(deps.batchSize ?? 200);
  for (const record of records) {
    try {
      const sourceDue =
        record.sourcePurgedAt === null && isRetentionDue(record.deletedAt, deps.config.sourceDays, now);
      const renderDue =
        record.renderPurgedAt === null && isRetentionDue(record.deletedAt, deps.config.renderDays, now);

      if (sourceDue) {
        await purgeKeys(deps.storage, record.sourceKeys);
        await deps.repo.markSourcePurged(record.id, now);
        result.keysPurged += record.sourceKeys.length;
      }
      if (renderDue) {
        await purgeKeys(deps.storage, record.renderKeys);
        await deps.repo.markRenderPurged(record.id, now);
        result.keysPurged += record.renderKeys.length;
      }

      const sourceDone = record.sourcePurgedAt !== null || sourceDue;
      const renderDone = record.renderPurgedAt !== null || renderDue;
      if (sourceDone && renderDone) {
        await deps.repo.markPurged(record.id, now);
      }
      result.recordsProcessed += 1;
    } catch (error) {
      result.failures += 1;
      const message = sanitizeRetentionError(error);
      await deps.repo.recordFailure(record.id, message);
      deps.logger?.warn(`Retention purge failed for project ${record.projectId}: ${message}`);
    }
  }

  const auditCutoff = new Date(now.getTime() - deps.config.auditDays * DAY_MS);
  result.auditEventsPurged = await deps.repo.purgeAuditEvents(auditCutoff);

  deps.logger?.log(
    `Retention sweep: ${result.recordsProcessed} record(s), ${result.keysPurged} object(s) purged, ` +
      `${result.auditEventsPurged} audit event(s) aged out, ${result.failures} failure(s)`,
  );
  return result;
}

/**
 * Prisma adapter. Typed structurally against `PrismaService` so the unit
 * tests can pass a plain fake; the real client satisfies the same shapes.
 */
export interface RetentionPrismaLike {
  retentionRecord: {
    findMany(args: {
      where: { purgedAt: null };
      orderBy: { deletedAt: "asc" };
      take: number;
    }): PromiseLike<RetentionRecordRow[]>;
    update(args: { where: { id: string }; data: Record<string, unknown> }): PromiseLike<unknown>;
  };
  auditEvent: {
    deleteMany(args: { where: { createdAt: { lt: Date } } }): PromiseLike<{ count: number }>;
  };
}

export function retentionRepoFor(prisma: RetentionPrismaLike): RetentionRepo {
  return {
    findDue: async (limit) =>
      prisma.retentionRecord.findMany({
        where: { purgedAt: null },
        orderBy: { deletedAt: "asc" },
        take: limit,
      }),
    markSourcePurged: async (id, at) => {
      await prisma.retentionRecord.update({ where: { id }, data: { sourcePurgedAt: at } });
    },
    markRenderPurged: async (id, at) => {
      await prisma.retentionRecord.update({ where: { id }, data: { renderPurgedAt: at } });
    },
    markPurged: async (id, at) => {
      await prisma.retentionRecord.update({ where: { id }, data: { purgedAt: at } });
    },
    recordFailure: async (id, message) => {
      await prisma.retentionRecord.update({
        where: { id },
        data: { attempts: { increment: 1 }, lastError: message },
      });
    },
    purgeAuditEvents: async (before) => {
      const deleted = await prisma.auditEvent.deleteMany({ where: { createdAt: { lt: before } } });
      return deleted.count;
    },
  };
}
