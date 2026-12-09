/**
 * M1-08 per-job lease control (`EDIT-DOCUMENT.md` §11.3, `TECH-09`):
 * heartbeat every `policy.heartbeatMs` (extends the 60 s TTL), and a
 * cancel/lease-liveness poll every `policy.cancelPollMs`.
 *
 * The control loop is what makes cancellation cooperative (X-02) and
 * makes a lost lease observable to a running executor: when another
 * replica reclaims our expired lease, `lockedBy` changes and this loop
 * reports `"lost"` — the executor stops the child and the processor
 * writes NOTHING further (every terminal write is a `lockedBy` CAS, so a
 * stale worker is structurally unable to corrupt the row).
 *
 * Plain class on purpose: the render worker is function-wired like the
 * legacy workers (decision D-R06), one instance per job execution.
 */
import type { RenderJobRepository } from "../../domain/repositories/edit-document.repositories";
import type { RenderPolicy } from "./render-config";

export type LeaseSignal = "running" | "cancelled" | "lost";

export class RenderLeaseService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private signalState: LeaseSignal = "running";
  private nextHeartbeatAt = 0;
  private inFlight = false;

  public constructor(
    private readonly jobs: RenderJobRepository,
    private readonly policy: RenderPolicy,
    private readonly jobId: string,
    private readonly workerId: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Current liveness signal; the executor polls this (cheap, no I/O). */
  public signal(): LeaseSignal {
    return this.signalState;
  }

  /**
   * Start the control loop. The first heartbeat happens immediately so
   * the lease is freshly extended before the executor spawns FFmpeg.
   */
  public start(): void {
    if (this.timer !== null) return;
    void this.tick();
    this.timer = setInterval(() => {
      void this.tick();
    }, this.policy.cancelPollMs);
    // Never keep the process alive just for lease bookkeeping.
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async tick(): Promise<void> {
    if (this.signalState !== "running" || this.inFlight) return;
    this.inFlight = true;
    try {
      const record = await this.jobs.findForWorker(this.jobId);
      if (record === null || record.status !== "running" || record.lockedBy !== this.workerId) {
        // Reclaimed, cancelled-from-elsewhere or terminal: our lease is
        // gone. Do not write anything further.
        this.signalState = "lost";
        return;
      }
      if (record.cancelRequestedAt !== null) {
        this.signalState = "cancelled";
        return;
      }
      const nowTs = this.now().getTime();
      if (nowTs >= this.nextHeartbeatAt) {
        const alive = await this.jobs.heartbeat(this.jobId, this.workerId, this.now(), this.policy.leaseTtlMs);
        if (!alive) {
          this.signalState = "lost";
          return;
        }
        this.nextHeartbeatAt = nowTs + this.policy.heartbeatMs;
      }
    } catch {
      // Transient DB error: keep the loop alive; the lease TTL (60 s) is
      // far longer than this poll interval, so one failed tick is safe.
      // Persistent failure surfaces through the next successful read.
    } finally {
      this.inFlight = false;
    }
  }
}
