import { Injectable, Logger } from "@nestjs/common";
import {
  estimateCost,
  parseStoredTranscript,
  type RenderUsageInput,
  type TranscriptionUsageInput,
} from "@spikeclip/shared";
import { BudgetExceededError } from "../../domain/exceptions/budget-exceeded.exception";
import { PrismaService } from "../../infrastructure/database/prisma.service";

/**
 * C3c — PRD §16: "monthly spend capped by `MAX_MONTHLY_COST_USD`
 * enforced fail-closed against B6 usage accounting".
 *
 * Semantics (all decisions are deny-safe):
 * - unset / empty env      → no cap configured → allow (opt-in feature);
 * - set but invalid        → deny (`misconfigured`) — a typo must never
 *                            silently become "unlimited";
 * - month-to-date >= cap   → deny (`over-budget`);
 * - usage query fails      → deny (`usage-unavailable`) — cannot prove we
 *                            are under budget ⇒ do not spend.
 *
 * The spend basis is the SAME versioned `estimateCost` table the FR-019
 * usage report reads (`UsageService`), computed over rows created since
 * the first day of the current UTC month, so the cap and the report can
 * never disagree about what counts as spend.
 */
export type MonthlyBudget =
  | { kind: "unlimited" }
  | { kind: "limit"; micros: number }
  | { kind: "invalid" };

/** Pure parse of `MAX_MONTHLY_COST_USD` (dollars) into whole micros. */
export function parseMonthlyBudget(
  env: Record<string, string | undefined>,
): MonthlyBudget {
  const raw = env.MAX_MONTHLY_COST_USD;
  if (raw === undefined || raw.trim() === "") return { kind: "unlimited" };
  const value = Number(raw.trim());
  // Fail closed: anything that is not a finite, non-negative dollar amount
  // (NaN, negatives, "1e999") is a configuration error, not "no cap".
  if (!Number.isFinite(value) || value < 0) return { kind: "invalid" };
  const micros = Math.round(value * 1_000_000);
  // The accounting path uses integer micros. Reject amounts that cannot be
  // represented exactly rather than silently rounding an effectively
  // unbounded cap into an unsafe JavaScript number.
  if (!Number.isSafeInteger(micros)) return { kind: "invalid" };
  return { kind: "limit", micros };
}

function monthStartUtc(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

@Injectable()
export class BudgetService {
  private readonly logger = new Logger(BudgetService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Assert a spend-initiating operation may run. Call AFTER authorization
   * and BEFORE enqueueing/creating the work it pays for.
   *
   * Resolves when allowed; throws `BudgetExceededError` (402 at the HTTP
   * boundary) when denied. Never returns a boolean — every caller treats
   * the denial as an exception, so no call site can forget the gate.
   */
  async assertWithinBudget(): Promise<void> {
    const budget = parseMonthlyBudget(process.env);
    if (budget.kind === "unlimited") return;
    if (budget.kind === "invalid") {
      this.logger.error(
        "MAX_MONTHLY_COST_USD is not a valid amount; denying spend (fail-closed)",
      );
      throw new BudgetExceededError("misconfigured");
    }

    let usedMicros: number;
    try {
      usedMicros = await this.monthToDateMicros();
    } catch (error) {
      // Fail-closed: an unreadable usage ledger must never mean "unlimited".
      this.logger.error(
        `Monthly spend lookup failed; denying spend (fail-closed): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw new BudgetExceededError("usage-unavailable");
    }

    if (usedMicros >= budget.micros) {
      this.logger.warn(
        `Monthly budget reached: ${usedMicros}/${budget.micros} micros estimated; denying new spend`,
      );
      throw new BudgetExceededError("over-budget");
    }
  }

  /** Month-to-date estimated spend (micros) from B6 usage rows. */
  private async monthToDateMicros(): Promise<number> {
    const since = monthStartUtc(new Date());
    const [contentMaps, renderJobs] = await Promise.all([
      this.prisma.contentMap.findMany({
        where: { createdAt: { gte: since } },
        select: { provider: true, model: true, segments: true },
      }),
      this.prisma.renderJob.findMany({
        where: { createdAt: { gte: since } },
        select: { rendererVersion: true, clip: { select: { duration: true } } },
      }),
    ]);

    // One estimateCost entry per row: the rate lookup is per provider/model
    // (or renderer version), so row-per-entry sums identically to the
    // aggregated form UsageService reports.
    const transcriptions: TranscriptionUsageInput[] = contentMaps.map((cm) => {
      const parsed = parseStoredTranscript(cm.segments);
      // An unreadable usage row is not zero spend. Treat it as an accounting
      // failure so assertWithinBudget() denies new spend (fail closed).
      if (!parsed.ok) throw new Error("Stored transcript is invalid; usage cannot be accounted safely.");
      const minutes = parsed.segments.reduce(
        (sum, s) => sum + Math.max(0, s.end - s.start),
        0,
      ) / 60;
      return { provider: cm.provider, model: cm.model, count: 1, minutes };
    });
    const renders: RenderUsageInput[] = renderJobs.map((job) => ({
      rendererVersion: job.rendererVersion,
      count: 1,
      minutes:
        job.clip.duration !== null && job.clip.duration > 0 ? job.clip.duration / 60 : 0,
    }));
    return estimateCost({ transcriptions, renders }).totalMicros;
  }
}
