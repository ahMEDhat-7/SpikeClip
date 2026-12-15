import type { AuditAction } from "../audit-actions";

export const AUDIT_EVENT_REPOSITORY = "AUDIT_EVENT_REPOSITORY";

export interface AuditEventRecord {
  id: string;
  actorUserId: string | null;
  organizationId: string | null;
  projectId: string | null;
  action: AuditAction;
  targetType: string;
  targetId: string;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
}

export interface AuditEventInput {
  actorUserId: string | null;
  organizationId?: string | null;
  projectId?: string | null;
  action: AuditAction;
  targetType: string;
  targetId: string;
  metadata?: Record<string, unknown> | null;
}

/**
 * Append-only audit trail (SECURITY-AUTH.md §12). There is intentionally no
 * update or delete method: rows are written once and read back, newest first.
 */
export interface AuditEventRepository {
  record(data: AuditEventInput): Promise<AuditEventRecord>;
  listForActor(actorUserId: string, limit: number): Promise<AuditEventRecord[]>;
  listForOrganization(organizationId: string, limit: number): Promise<AuditEventRecord[]>;
}
