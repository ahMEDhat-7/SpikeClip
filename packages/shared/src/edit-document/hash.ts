/**
 * Revision hashing (v2.2 §6.2, PROP-08/PROP-07/TECH-17).
 *
 * The shared module imports NO digest implementation: neither `node:crypto`
 * nor WebCrypto. The digest is injected as a `DigestPort`
 * (server: node:crypto SHA-256; web preview: WebCrypto). Same bytes ⇒ same
 * hash in every environment (deterministic JCS → SHA-256 hex).
 */
import { canonicalizeDocument } from "./canonicalize";

/** Injected digest: 32-byte SHA-256 of `utf8`, returned as Uint8Array. */
export type DigestPort = (utf8: Uint8Array) => Promise<Uint8Array> | Uint8Array;

export function toLowerHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Canonical bytes → 64 lowercase hex SHA-256.
 * Input should be `canonicalizeDocument(doc)` output (the hash input is
 * EXACTLY the validated NFC content; envelope fields never enter the hash).
 */
export async function computeDocumentHash(bytes: Uint8Array, digest: DigestPort): Promise<string> {
  const out = await digest(bytes);
  if (out.byteLength !== 32) {
    throw new TypeError(`DigestPort must produce 32 bytes, got ${out.byteLength}`);
  }
  return toLowerHex(out);
}

/** Convenience: full pipeline `doc → JCS bytes → SHA-256 hex`. */
export async function hashDocument(doc: unknown, digest: DigestPort): Promise<string> {
  return computeDocumentHash(canonicalizeDocument(doc), digest);
}
