/**
 * M1-05 persistence error taxonomy.
 *
 * Mapped from Prisma/FK outcomes so no raw driver error (SQL, constraint
 * name, storage key) ever reaches a controller (H-10, I-28).
 *
 * HTTP mapping (M1-10):
 * - EDIT_HISTORY_REQUIRES_RETENTION → 409
 * - REVISION_CONFLICT / IDEMPOTENCY_KEY_CONFLICT / RENDER_JOB_DEDUPE_CONFLICT → 409
 * - SOURCE_MEDIA_UNAVAILABLE / INTERNAL → 404/500 respectively
 */
export const PERSISTENCE_ERROR_CODES = [
  "RESOURCE_NOT_FOUND", // cross-tenant or unknown id → HTTP 404 (no existence leak)
  "EDIT_HISTORY_REQUIRES_RETENTION", // clip/project has revision history → HTTP 409
  "REVISION_CONFLICT", // duplicate (clipId, revision) → HTTP 409
  "IDEMPOTENCY_KEY_CONFLICT", // same key, different document hash → HTTP 409
  "RENDER_JOB_DEDUPE_CONFLICT", // unexpected dedupe mismatch → HTTP 409
  "EDIT_DOCUMENT_INVALID", // document failed re-validation on write → HTTP 422
  "DOCUMENT_HASH_COLLISION", // declared hash ≠ canonical content → hard 500 + alert (D4)
  "SOURCE_MEDIA_UNAVAILABLE",
  "PERSISTENCE_INTERNAL",
] as const;

export type PersistenceErrorCode = (typeof PERSISTENCE_ERROR_CODES)[number];

export class PersistenceError extends Error {
  constructor(
    readonly code: PersistenceErrorCode,
    message: string,
    readonly details?: Readonly<Record<string, string>>,
  ) {
    super(message);
    this.name = "PersistenceError";
  }
}

/** Safe, capped, sanitized free-text for RenderJob.errorMessage etc. */
export function sanitizeErrorMessage(input: string, cap = 500): string {
  return input.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, cap);
}
