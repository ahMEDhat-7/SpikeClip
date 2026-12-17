/**
 * M1-10 — v1 API closed error taxonomy (EDIT-DOCUMENT.md §14.1).
 *
 * Every v1 error is a `V1ApiException` carrying a `code` from the CLOSED
 * 21-value set (19 M1 codes + `TRANSCRIPT_UNAVAILABLE` + `BUDGET_EXCEEDED`).
 * The `V1ProblemDetailsFilter` is the ONLY place these are serialized
 * (C-17): `application/problem+json`, `traceId` set on the response header
 * and returned in the body, `detail` sanitized (no stderr, paths, storage
 * keys or signed URLs — H-10, I-28).
 */
export type V1ProblemCode =
  | "REVISION_CONFLICT"
  | "INVALID_COMMAND"
  | "DOCUMENT_INVALID"
  | "INVALID_IDENTIFIER"
  | "DOCUMENT_LIMIT_EXCEEDED"
  | "DOCUMENT_EXCEEDS_MAX_DURATION"
  | "CAPTION_CUES_OVERLAP"
  | "EMPTY_CAPTION_TEXT"
  | "CROP_ASPECT_MISMATCH"
  | "SOURCE_MEDIA_UNAVAILABLE"
  | "TRANSCRIPT_UNAVAILABLE"
  | "DOCUMENT_HASH_COLLISION"
  | "EDIT_HISTORY_REQUIRES_RETENTION"
  | "IDEMPOTENCY_KEY_CONFLICT"
  | "RATE_LIMITED"
  | "DOWNLOAD_NOT_READY"
  | "DOWNLOAD_URL_EXPIRED"
  | "PAYLOAD_TOO_LARGE"
  | "INVALID_COMMAND_BATCH"
  /// C3c — PRD §16 monthly cost cap reached (HTTP 402).
  | "BUDGET_EXCEEDED"
  | "INTERNAL";

/** Status mapping for every closed code (M1-10 spec). */
export const V1_CODE_STATUS: Record<V1ProblemCode, number> = {
  REVISION_CONFLICT: 409,
  INVALID_COMMAND: 422,
  DOCUMENT_INVALID: 422,
  INVALID_IDENTIFIER: 400,
  DOCUMENT_LIMIT_EXCEEDED: 422,
  DOCUMENT_EXCEEDS_MAX_DURATION: 422,
  CAPTION_CUES_OVERLAP: 422,
  EMPTY_CAPTION_TEXT: 422,
  CROP_ASPECT_MISMATCH: 422,
  SOURCE_MEDIA_UNAVAILABLE: 404,
  /// The clip's source has no readable transcript yet (seed-captions).
  TRANSCRIPT_UNAVAILABLE: 409,
  DOCUMENT_HASH_COLLISION: 500,
  EDIT_HISTORY_REQUIRES_RETENTION: 409,
  IDEMPOTENCY_KEY_CONFLICT: 409,
  RATE_LIMITED: 429,
  DOWNLOAD_NOT_READY: 409,
  DOWNLOAD_URL_EXPIRED: 410,
  PAYLOAD_TOO_LARGE: 413,
  INVALID_COMMAND_BATCH: 422,
  BUDGET_EXCEEDED: 402,
  INTERNAL: 500,
};

/** Optional per-field detail for validation failures. */
export interface V1FieldError {
  readonly path: string;
  readonly code: V1ProblemCode;
  readonly message: string;
}

export class V1ApiException extends Error {
  constructor(
    readonly code: V1ProblemCode,
    message: string,
    readonly fieldErrors?: readonly V1FieldError[],
  ) {
    super(message);
    this.name = "V1ApiException";
  }

  get status(): number {
    return V1_CODE_STATUS[this.code];
  }
}

/** 404 without existence leak — the cross-tenant mapping (TECH-13). */
export class V1ResourceNotFound extends Error {
  constructor() {
    super("Resource not found");
    this.name = "V1ResourceNotFound";
  }
}
