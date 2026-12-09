/**
 * M1-08 cross-replica global render slot (`TECH-09`, §11.2 "Global slot",
 * decision D-R03).
 *
 * The cap is DATABASE-backed so it holds across replicas and processes —
 * an in-process mutex or BullMQ concurrency is explicitly not a fallback
 * (`TECH-09` failure fallback: "Do not fall back to in-process
 * concurrency only").
 *
 * Implementation: `pg_try_advisory_xact_lock` on a key family
 * (`policy.globalSlotKey + i`, i < globalCap) inside ONE interactive
 * transaction that stays open for the whole render:
 * - only `globalCap` holders can exist cluster-wide (cap 1 = one key);
 * - the lock releases automatically on commit, rollback, connection loss
 *   or process death — a killed replica can never wedge the slot;
 * - the transaction timeout always exceeds the executor timeout so the
 *   slot can never be released while a render is still running.
 *
 * **Connection isolation (critical):** the slot transaction is opened on a
 * DEDICATED `PrismaClient` instance, never on the shared `PrismaService`.
 * The shared client's built-in pool defaults to `connection_limit = 1`;
 * holding a transaction on that client for the entire render would hold
 * the client's only connection and every nested CAS/heartbeat/staged-write
 * query (all issued on the shared client) would wait for a connection and
 * fail with P2024 — a self-deadlock. A dedicated client has its own pool;
 * its single connection is occupied by nothing but the open slot
 * transaction (a session-level fact: the advisory xact lock lives on the
 * session, and connection_limit 1 guarantees one session for the whole
 * lock hold, so the lock is released exactly when the transaction ends).
 * Cost: one extra Postgres connection per process that runs the render
 * worker. This is documented here because it is the load-bearing property
 * of the design, not an implementation detail.
 *
 * A busy slot is NOT a failure: the caller waits (bounded by
 * `slotMaxWaitMs`) and then reports busy, which the worker maps to a
 * delayed BullMQ retry without consuming a render attempt.
 */
import { Prisma } from "@prisma/client";
import type { PrismaClient } from "@prisma/client";
import type { RenderPolicy } from "./render-config";

export const SLOT_BUSY = Symbol("RENDER_SLOT_BUSY");
export type SlotResult<T> = { readonly acquired: true; readonly value: T } | typeof SLOT_BUSY;

interface LockRow {
  locked: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export class RenderGlobalSlot {
  public constructor(
    private readonly slotClient: PrismaClient,
    private readonly policy: RenderPolicy,
  ) {}

  private keyFamily(): number[] {
    const keys: number[] = [];
    for (let i = 0; i < this.policy.globalCap; i += 1) {
      keys.push(this.policy.globalSlotKey + i);
    }
    return keys;
  }

  /**
   * Run `fn` while holding one key of the global slot family.
   * Returns `SLOT_BUSY` when no key could be taken within the bounded
   * wait. `fn`'s result is returned verbatim; a throw rolls the
   * transaction back (releasing the lock) and propagates. `fn` MUST use
   * the shared client, never `slotClient` (connection isolation above).
   */
  async runExclusively<T>(fn: () => Promise<T>): Promise<SlotResult<T>> {
    const deadline = Date.now() + this.policy.slotMaxWaitMs;
    for (;;) {
      const attempt = await this.tryOnce(fn);
      if (attempt !== null) return attempt;
      if (Date.now() >= deadline) {
        return SLOT_BUSY;
      }
      await sleep(this.policy.slotPollMs);
    }
  }

  /**
   * One acquisition attempt: an interactive transaction on the dedicated
   * client that takes a free key (if any) and, having taken it, executes
   * `fn` inside the still-open transaction so the lock is held for the
   * whole render.
   */
  private async tryOnce<T>(fn: () => Promise<T>): Promise<SlotResult<T> | null> {
    return this.slotClient.$transaction(
      async (tx) => {
        for (const key of this.keyFamily()) {
          const rows = await tx.$queryRaw<LockRow[]>(
            Prisma.sql`SELECT pg_try_advisory_xact_lock(${key}) AS locked`,
          );
          if (rows[0]?.locked === true) {
            return { acquired: true as const, value: await fn() };
          }
        }
        // No key free: commit releases nothing we hold; caller retries.
        return null;
      },
      {
        // Must always exceed execTimeout + SIGTERM grace + margin
        // (loadRenderPolicy enforces the same relationship).
        timeout: this.policy.slotTxTimeoutMs,
        maxWait: 5_000,
      },
    );
  }

  /** Best-effort close of the dedicated pool (worker shutdown). */
  async close(): Promise<void> {
    try {
      await this.slotClient.$disconnect();
    } catch {
      // shutdown path: never block the worker stop on a pool close error.
    }
  }
}
