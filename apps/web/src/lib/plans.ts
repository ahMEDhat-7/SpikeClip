import { PLAN_LIMITS, PlanTier, UNLIMITED, type PlanTierValue } from "@spikeclip/shared";

/**
 * Single source of truth for plan limits shown in the web UI.
 *
 * The numerical limits come from `@spikeclip/shared` (`PLAN_LIMITS`), which the
 * API also uses when creating users and granting exports. Pages must read
 * limits and prices from this module instead of hard-coding numbers so the
 * marketing copy can never drift from enforcement again (Phase 2 decision).
 */
export const PLAN_ORDER: readonly PlanTierValue[] = [
  PlanTier.FREE,
  PlanTier.PRO,
  PlanTier.TEAM,
];

export const PLAN_PRICES: Record<
  PlanTierValue,
  { monthly: number; annual: number }
> = {
  free: { monthly: 0, annual: 0 },
  pro: { monthly: 19, annual: 15 },
  team: { monthly: 49, annual: 39 },
};

export { PLAN_LIMITS, PlanTier, UNLIMITED };
export type { PlanTierValue };

export function isUnlimited(limit: number): boolean {
  return limit === UNLIMITED;
}

export function hasPlanFeature(
  limit: number,
  used: number,
): boolean {
  return limit === UNLIMITED || used < limit;
}
