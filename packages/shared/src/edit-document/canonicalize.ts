/**
 * RFC 8785 (JCS) canonical JSON serializer — in-house implementation (TECH-17
 * closed at design: "implemented once in the shared module", no dependency).
 *
 * Rules (JCS §2.2/§2.3 as applied to ECMAScript values):
 * - object keys sorted in UTF-16 code unit order; no insignificant whitespace
 * - strings: U+0022, U+005C and codepoints < U+0020 escaped as
 *   \" \\ \b \f \n \r \t \uXXXX (lowercase hex, 4 digits); other characters
 *   kept literal
 * - numbers: ECMAScript serialization (String of the value)
 * - arrays preserve their existing order (JCS does not reorder arrays); for
 *   EditDocument the caller guarantees the fixed canonical array order
 *   (v2.2 §6.1 rule 2)
 * - output: UTF-8 bytes
 *
 * The module is pure: no Node, filesystem, network, clock, random, browser,
 * NestJS or Prisma imports (PROP-01). It operates on already-validated,
 * NFC-normalized values from `parseEditDocument` (or profile objects).
 */

const ESCAPE: Readonly<Record<number, string>> = {
  0x22: '\\"',
  0x5c: "\\\\",
  0x08: "\\b",
  0x0c: "\\f",
  0x0a: "\\n",
  0x0d: "\\r",
  0x09: "\\t",
};

function hex4(code: number): string {
  return ("000" + code.toString(16)).slice(-4);
}

function appendString(out: string[], value: string): void {
  out.push('"');
  const len = value.length;
  for (let i = 0; i < len; i++) {
    const ch = value.charCodeAt(i);
    const esc = ESCAPE[ch];
    if (esc !== undefined) {
      out.push(esc);
    } else if (ch < 0x20) {
      out.push(`\\u${hex4(ch)}`);
    } else {
      out.push(value[i]);
    }
  }
  out.push('"');
}

function canonValue(value: unknown, out: string[]): void {
  if (value === null) {
    out.push("null");
    return;
  }
  if (value === undefined) {
    throw new TypeError("JCS: undefined is not a valid JSON value");
  }
  const type = typeof value;
  if (type === "string") {
    appendString(out, value as string);
    return;
  }
  if (type === "boolean") {
    out.push(value ? "true" : "false");
    return;
  }
  if (type === "number") {
    // Values reaching canonicalization have already been validated as finite
    // safe integers / finite positive fps (I-18, PROP-08), so ECMAScript
    // serialization is well-defined here.
    out.push(String(value));
    return;
  }
  if (Array.isArray(value)) {
    out.push("[");
    for (let i = 0; i < value.length; i++) {
      if (i > 0) out.push(",");
      const item = value[i];
      if (item === undefined) throw new TypeError("JCS: undefined in array");
      canonValue(item, out);
    }
    out.push("]");
    return;
  }
  if (type === "object") {
    const keys = Object.keys(value as Record<string, unknown>).sort(); // UTF-16 code unit order
    out.push("{");
    for (let i = 0; i < keys.length; i++) {
      if (i > 0) out.push(",");
      const key = keys[i];
      appendString(out, key);
      out.push(":");
      canonValue((value as Record<string, unknown>)[key], out);
    }
    out.push("}");
    return;
  }
  throw new TypeError(`JCS: unsupported value of type ${type}`);
}

function utf8FromAsciiPieces(pieces: string[]): Uint8Array {
  // Pieces may contain multi-char UTF-16; encode the joined string to UTF-8.
  const joined = pieces.join("");
  const bytes = new Uint8Array(new TextEncoder().encode(joined));
  return bytes;
}

/** Canonical JCS UTF-8 bytes of a validated document (or profile/manifest). */
export function canonicalizeDocument(doc: unknown): Uint8Array {
  const out: string[] = [];
  canonValue(doc, out);
  return utf8FromAsciiPieces(out);
}
