import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  AUDIT_EVENT_REPOSITORY,
  type AuditEventInput,
  type AuditEventRecord,
  type AuditEventRepository,
} from "../../domain/repositories/audit-event.repository";

export type { AuditAction } from "../../domain/audit-actions";

/** Cap on audit reads — newest first, enough for a UI page. */
export const AUDIT_PAGE_SIZE = 100;

/**
 * Audit trail service (SECURITY-AUTH.md §12).
 *
 * Writes are **best-effort**: a failure to persist an audit row is logged at
 * error level but never fails the operation that triggered it — an outage in
 * the audit path must not lock owners out of their own organization. This is
 * a deliberate availability-over-completeness trade-off; the error log is the
 * signal for alerting. Reads are plain repository calls scoped by the caller
 * (actor trail) or by an organization membership check performed by the
 * invoking service.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    @Inject(AUDIT_EVENT_REPOSITORY) private readonly repo: AuditEventRepository,
  ) {}

  /** Record an event; never throws. */
  async record(input: AuditEventInput): Promise<void> {
    try {
      await this.repo.record(input);
    } catch (error) {
      this.logger.error(
        `audit write failed action=${input.action} target=${input.targetType}:${input.targetId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /** The caller's own trail (personal audit view). */
  async listForActor(actorUserId: string, limit = AUDIT_PAGE_SIZE): Promise<AuditEventRecord[]> {
    return this.repo.listForActor(actorUserId, clampLimit(limit));
  }

  /**
   * Organization trail. The CALLER must have already verified membership with
   * the `manageOrganization` capability (owner/admin) — this service trusts
   * the caller's check, it does not re-derive permissions.
   */
  async listForOrganization(
    organizationId: string,
    limit = AUDIT_PAGE_SIZE,
  ): Promise<AuditEventRecord[]> {
    return this.repo.listForOrganization(organizationId, clampLimit(limit));
  }
}

function clampLimit(limit: number): number {
  if (!Number.isFinite(limit) || limit < 1) return AUDIT_PAGE_SIZE;
  return Math.min(Math.floor(limit), AUDIT_PAGE_SIZE);
}
