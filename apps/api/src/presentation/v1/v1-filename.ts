/**
 * M1-10 — pure RFC 5987 `Content-Disposition` filename encoder (TECH-11).
 *
 * Rules:
 * - Dangerous characters (CR, LF, NUL, `"`, any other control char) are
 *   rejected BEFORE the header is built — header-injection attempt
 *   (caller maps the flag to 400 `INVALID_IDENTIFIER`).
 * - Output always carries an ASCII `filename=` fallback: the requested
 *   name stripped to `[A-Za-z0-9._-]`; empty result → `download.bin`.
 * - `filename*=UTF-8''<percent-encoding>` uses the RFC 5987 attr-char set
 *   (ALPHA DIGIT `!#$&+^_`|~`); every other UTF-8 byte is `%XX`
 *   (uppercase hex). Arabic fixture names round-trip.
 *
 * PURE: no I/O, no environment access.
 */

/**
 * Express (`qs`) decodes repeated query params (`?name=a&name=b`) into a
 * `string[]`, but these download params are scalar-only. Take the first value
 * and return `undefined` for an empty repetition. This gives the boundary an
 * explicit type instead of letting an array flow into string APIs
 * (CodeQL "type confusion: query param may be array or string").
 */
export function toSingleString(
  value: string | string[] | undefined | null,
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) return value.length > 0 ? value[0] : undefined;
  return value;
}

/** Reject CR/LF/NUL/`"`/control chars — header-injection vector. */
export function isSafeFilename(name: string): boolean {
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (code === 0) return false; // NUL
    if (name[i] === '"') return false;
    if (code < 0x20 || code === 0x7f) return false; // C0 controls, DEL
  }
  return true;
}

/** ASCII fallback: strip to `[A-Za-z0-9._-]`; empty → `download.bin`. */
export function asciiFilenameFallback(name: string): string {
  const stripped = name.replace(/[^A-Za-z0-9._-]/g, "").replace(/^[._-]+/, "");
  return /[A-Za-z0-9]/.test(stripped) ? stripped : "download.bin";
}

/**
 * RFC 5987 percent-encoding over UTF-8 bytes: attr chars verbatim
 * (ALPHA DIGIT and `!#$&+^_`|~`), everything else `%XX` uppercase.
 */
export function rfc5987Value(name: string): string {
  const bytes = new TextEncoder().encode(name);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (byte === undefined) continue;
    const ch = String.fromCharCode(byte);
    if (isAttrChar(ch)) {
      out += ch;
    } else {
      out += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    }
  }
  return out;
}

function isAttrChar(ch: string): boolean {
  return (
    (ch >= "A" && ch <= "Z") ||
    (ch >= "a" && ch <= "z") ||
    (ch >= "0" && ch <= "9") ||
    "!#$&+^_`|~-.".includes(ch)
  );
}

/**
 * Full `Content-Disposition` value for a v1 download.
 * The caller MUST check `isSafeFilename` first (this function never rejects).
 */
export function encodeContentDisposition(name: string): string {
  const fallback = asciiFilenameFallback(name);
  return `attachment; filename="${fallback}"; filename*=UTF-8''${rfc5987Value(name)}`;
}
