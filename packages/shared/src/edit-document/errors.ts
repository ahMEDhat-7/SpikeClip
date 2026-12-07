/**
 * EditDocument closed error taxonomy (v2.2 §14.1, §2.1).
 *
 * `code` is a closed union. `message` is safe and user-facing: it must never
 * contain raw Zod output, stderr, filesystem paths, storage keys or provider
 * text (H-10, I-28).
 */

export type DocumentErrorCode =
  | "INVALID_IDENTIFIER"
  | "INVALID_COMMAND"
  | "INVALID_COMMAND_BATCH"
  | "DOCUMENT_INVALID"
  | "DOCUMENT_LIMIT_EXCEEDED"
  | "DOCUMENT_EXCEEDS_MAX_DURATION"
  | "CAPTION_CUES_OVERLAP"
  | "EMPTY_CAPTION_TEXT"
  | "CROP_ASPECT_MISMATCH"
  | "REVISION_CONFLICT"
  | "IDEMPOTENCY_KEY_CONFLICT"
  | "SOURCE_MEDIA_UNAVAILABLE"
  | "DOCUMENT_HASH_COLLISION"
  | "EDIT_HISTORY_REQUIRES_RETENTION"
  | "DOWNLOAD_NOT_READY"
  | "DOWNLOAD_URL_EXPIRED"
  | "RATE_LIMITED"
  | "PAYLOAD_TOO_LARGE"
  | "INTERNAL";

export type DocumentError = {
  readonly code: DocumentErrorCode;
  readonly message: string;
  readonly path?: ReadonlyArray<string | number>;
};

export type CommandError = DocumentError & {
  readonly commandIndex: number;
};

export type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export function err(code: DocumentErrorCode, message: string, path?: ReadonlyArray<string | number>): DocumentError {
  return path === undefined ? { code, message } : { code, message, path: [...path] };
}
