/**
 * Closed set of audited actions (SECURITY-AUTH.md §12).
 *
 * Keeping the set explicit means a typo in a call site fails to compile, and
 * the read API can be filtered/validated against a known vocabulary. Adding
 * an action is an additive change: extend this union, nothing else.
 */
export const AUDIT_ACTIONS = [
  "organization.created",
  "organization.renamed",
  "organization.deleted",
  "organization.member_role_changed",
  "organization.member_removed",
  "organization.member_left",
  "organization.invitation_created",
  "organization.invitation_accepted",
  "organization.invitation_rejected",
  "organization.invitation_revoked",
  "project.deleted",
  "source.rights_confirmed",
  "export.download_issued",
  "pipeline.run_started",
  "pipeline.run_cancelled",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export function isAuditAction(value: unknown): value is AuditAction {
  return typeof value === "string" && (AUDIT_ACTIONS as readonly string[]).includes(value);
}
