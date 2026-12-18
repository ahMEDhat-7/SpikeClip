/**
 * C3b — retention windows (PRD §16 decision record: "Source media + proxies:
 * purged 30 days after project deletion; rendered clips: 90 days; audit
 * events: 1 year. All windows env-configurable (`RETENTION_*_DAYS`)").
 *
 * Parsed once at module load (see `retention.worker.ts`) so a malformed
 * value fails startup immediately — a typo silently disabling a purge
 * window for weeks is exactly the failure a fail-fast parse prevents.
 */

export interface RetentionConfig {
  /** Days after project deletion before source media + proxies are purged. */
  readonly sourceDays: number;
  /** Days after project deletion before rendered clips + packages are purged. */
  readonly renderDays: number;
  /** Days before audit events are removed from the append-only trail. */
  readonly auditDays: number;
}

/** PRD §16 locked values. */
export const RETENTION_DEFAULTS: RetentionConfig = {
  sourceDays: 30,
  renderDays: 90,
  auditDays: 365,
};

function parseDays(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(
      `${name}: expected a non-negative integer number of days, got "${raw}"`,
    );
  }
  return value;
}

/** Parse `RETENTION_SOURCE_DAYS` / `RETENTION_RENDER_DAYS` / `RETENTION_AUDIT_DAYS`. */
export function parseRetentionConfig(env: NodeJS.ProcessEnv = process.env): RetentionConfig {
  return {
    sourceDays: parseDays("RETENTION_SOURCE_DAYS", env.RETENTION_SOURCE_DAYS, RETENTION_DEFAULTS.sourceDays),
    renderDays: parseDays("RETENTION_RENDER_DAYS", env.RETENTION_RENDER_DAYS, RETENTION_DEFAULTS.renderDays),
    auditDays: parseDays("RETENTION_AUDIT_DAYS", env.RETENTION_AUDIT_DAYS, RETENTION_DEFAULTS.auditDays),
  };
}
