/**
 * EditDocument parse boundary (v2.2 §1.2, PROP-08).
 *
 * `parseEditDocument` is the ONLY accepted boundary. Pipeline:
 *  1. `EditDocumentCoreSchema` (strict object: rejects unknown keys and any
 *     envelope fields) — Zod 4 `z.core.$ZodError` handling, no raw Zod error
 *     leakage (I-28);
 *  2. numeric hygiene: `-0`/`NaN`/`Infinity` are rejected by schema refinements;
 *  3. cross-field invariants (`validateInvariants` + profile-aware I-08 and the
 *     §8.1 max-duration policy when a profile is supplied);
 *  4. write-boundary NFC normalization of every user-visible string
 *     (preserving ZWJ U+200D / ZWNJ U+200C), with lone-surrogate rejection.
 *     The value returned is the form that gets persisted and hashed
 *     (`parseEditDocument` output is the hash input; a separate read-only
 *     verifier checks stored documents, it never re-normalizes).
 *
 * Pure module: no I/O, no clock, no random (PROP-01).
 */
import { EditDocumentCoreSchema, type EditDocumentV1 } from "./schema";
import { validateInvariants, checkCropAspect, checkMaxDuration } from "./invariants";
import { canonicalizeDocument } from "./canonicalize";
import { err, type DocumentError, type Result } from "./errors";

/** Canonical document size cap, bytes (D1). */
export const MAX_DOCUMENT_BYTES = 256 * 1024;

const ENV_FIELDS = ["clipId", "projectId", "revision", "hash", "createdBy", "createdAt"];

/**
 * Rejects unpaired surrogates in a single string. Exported for the M1-03
 * reducer, which normalizes command-supplied caption text the same way the
 * document boundary does (I-18).
 */
export function hasLoneSurrogate(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      if (i + 1 >= s.length || s.charCodeAt(i + 1) < 0xdc00 || s.charCodeAt(i + 1) > 0xdfff) return true;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** NFC with ZWJ/ZWNJ preservation. Exported for the M1-03 reducer (I-18). */
export function normalizeUserText(s: string): string {
  return nfcPreserveJoiners(s);
}

/**
 * Rejects unpaired surrogates (invalid Unicode scalar sequences) anywhere in
 * a string value. Returns the offending top-level key or null.
 */
function findLoneSurrogate(value: unknown, path: ReadonlyArray<string | number>): string | null {
  const describe = (p: ReadonlyArray<string | number>): string => p.map((x) => String(x)).join(".");
  if (typeof value === "string") {
    for (let i = 0; i < value.length; i++) {
      const c = value.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        if (i + 1 >= value.length || value.charCodeAt(i + 1) < 0xdc00 || value.charCodeAt(i + 1) > 0xdfff) {
          return describe(path);
        }
        i++;
      } else if (c >= 0xdc00 && c <= 0xdfff) {
        return describe(path);
      }
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findLoneSurrogate(value[i], [...path, i]);
      if (hit !== null) return hit;
    }
    return null;
  }
  if (value !== null && typeof value === "object") {
    // Object.entries yields only enumerable string keys.
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const hit = findLoneSurrogate(v, [...path, k]);
      if (hit !== null) return hit;
    }
    return null;
  }
  return null;
}

/** NFC with ZWJ/ZWNJ preservation. NFC composes canonically and never
 *  decomposes ZWJ/ZWNJ; we explicitly assert both codepoints survive. */
function nfcPreserveJoiners(s: string): string {
  const out = s.normalize("NFC");
  // Defense: if a joiner was ever lost it is a data-corruption signal, not a
  // silent re-normalization.
  const zwjCount = (s.match(/\u200d/g) ?? []).length;
  const zwnjCount = (s.match(/\u200c/g) ?? []).length;
  if ((out.match(/\u200d/g) ?? []).length !== zwjCount || (out.match(/\u200c/g) ?? []).length !== zwnjCount) {
    throw new TypeError("NFC normalization must preserve ZWJ/ZWNJ");
  }
  return out;
}

function normalizeStrings(value: unknown): unknown {
  if (typeof value === "string") return nfcPreserveJoiners(value);
  if (Array.isArray(value)) return value.map(normalizeStrings);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = normalizeStrings(v);
    }
    return out;
  }
  return value;
}

function zodErrorMessage(result: unknown): string {
  // Sanitized message only; the closed `code` carries the typed signal.
  const issues = (result as { issues?: ReadonlyArray<{ code?: string; message?: string }> }).issues;
  if (!issues || issues.length === 0) return "Document failed validation.";
  const first = issues[0];
  return first?.message ?? "Document failed validation.";
}

/**
 * Profile-aware parse options. `profileWidth`/`profileHeight`/`maxDurationMs`
 * come from the immutable render profile registry (M1-06). When omitted the
 * profile-dependent invariants (I-08 aspect, §8.1 max duration) are skipped —
 * used only where a profile is structurally unavailable (tests of the
 * profile-agnostic subset). Production callers always supply them.
 */
export interface ParseOptions {
  readonly profileWidth?: number;
  readonly profileHeight?: number;
  readonly maxDurationMs?: number;
}

export function parseEditDocument(input: unknown, options: ParseOptions = {}): Result<EditDocumentV1, DocumentError> {
  // Top-level envelope leak check (defense in depth; strictObject already
  // rejects unknown keys — this gives the specific REVISION/identity error).
  if (input !== null && typeof input === "object" && !Array.isArray(input)) {
    for (const field of ENV_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(input, field)) {
        return { ok: false, error: err("DOCUMENT_INVALID", "Envelope fields are not allowed in the content document.", [field]) };
      }
    }
  }

  const parsed = EditDocumentCoreSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const isIdent = first?.message === "INVALID_IDENTIFIER";
    return {
      ok: false,
      error: {
        code: isIdent ? "INVALID_IDENTIFIER" : "DOCUMENT_INVALID",
        message: isIdent
          ? "Identifier is malformed."
          : zodErrorMessage({ issues: parsed.error.issues }),
        path: first?.path?.map((p) => (typeof p === "number" ? p : String(p))),
      },
    };
  }

  const doc = parsed.data;

  const solo = findLoneSurrogate(doc, []);
  if (solo !== null) {
    return { ok: false, error: err("DOCUMENT_INVALID", `String at '${solo}' contains an invalid surrogate sequence.`) };
  }

  const normalized = normalizeStrings(doc) as EditDocumentV1;

  const invariantError = validateInvariants(normalized);
  if (invariantError !== null) return { ok: false, error: invariantError };

  if (options.profileWidth !== undefined && options.profileHeight !== undefined) {
    const aspectError = checkCropAspect(normalized, options.profileWidth, options.profileHeight);
    if (aspectError !== null) return { ok: false, error: aspectError };
  }
  if (options.maxDurationMs !== undefined) {
    const durationError = checkMaxDuration(normalized, options.maxDurationMs);
    if (durationError !== null) return { ok: false, error: durationError };
  }

  // Size cap on the canonical form (D1).
  const bytes = canonicalizeDocument(normalized);
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
    return { ok: false, error: err("DOCUMENT_LIMIT_EXCEEDED", "Canonical document exceeds 256 KiB.") };
  }

  return { ok: true, value: normalized };
}

/**
 * Read-path verification (I-19 support): re-parses a STORED document and
 * checks that NFC re-normalization is a no-op. Never mutates; returns the
 * stored value if stable. A mismatch means stored != hashed form and the
 * caller must fail closed.
 */
export function verifyStoredDocument(input: unknown, options: ParseOptions = {}): Result<EditDocumentV1, DocumentError> {
  const parsed = parseEditDocument(input, options);
  if (!parsed.ok) return parsed;
  const stored = input as unknown as EditDocumentV1;
  const storedCanonical = canonicalizeDocument(stored);
  const normalizedCanonical = canonicalizeDocument(parsed.value);
  if (storedCanonical.byteLength !== normalizedCanonical.byteLength) {
    return { ok: false, error: err("DOCUMENT_INVALID", "Stored document is not in canonical NFC form.") };
  }
  for (let i = 0; i < storedCanonical.byteLength; i++) {
    if (storedCanonical[i] !== normalizedCanonical[i]) {
      return { ok: false, error: err("DOCUMENT_INVALID", "Stored document is not in canonical NFC form.") };
    }
  }
  return parsed;
}
