/**
 * C3c — PRD §16 fail-closed monthly cost cap (`MAX_MONTHLY_COST_USD`).
 *
 * Thrown BEFORE any spend-initiating work is enqueued or created
 * (transcription, scene generation, render jobs): month-to-date estimated
 * spend reached the cap, the cap itself is misconfigured, or usage
 * accounting could not be read. Deny rather than overspend — every reason
 * is a denial by design (fail-closed), never an allowance.
 *
 * The messages are deliberately user-safe: no env var names, SQL, provider
 * text or internals (H-10 / I-28), because they are returned verbatim in
 * both the legacy error envelope and the v1 problem-details body.
 */
export type BudgetDenialReason = "over-budget" | "misconfigured" | "usage-unavailable";

const MESSAGES: Record<BudgetDenialReason, string> = {
  "over-budget":
    "The monthly processing budget has been reached. New processing jobs are paused until the next budget period.",
  misconfigured:
    "The monthly processing budget is misconfigured. Processing is paused until the configuration is corrected.",
  "usage-unavailable":
    "Monthly spend could not be verified. Processing is paused until usage accounting is available again.",
};

export class BudgetExceededError extends Error {
  constructor(readonly reason: BudgetDenialReason) {
    super(MESSAGES[reason]);
    this.name = "BudgetExceededError";
  }
}
