/**
 * Appendix E golden vectors (v2.2 spec).
 *
 * Vector status: REFERENCE vectors produced by an independent RFC 8785
 * reference canonicalizer during planning. The implementation must
 * reproduce them byte-for-byte; a mismatch is an implementation defect,
 * not grounds to change the vector. Do not claim these vectors were
 * produced by the final implementation (Appendix B item 14).
 *
 * BLK-011 (spec defect, open): the spec table pins byte count + SHA-256
 * for the three cue-bearing fixtures (1, 2b, 3) but never names the cues'
 * startMs/endMs, and no reference-generator source exists in any spec
 * artifact. Byte-length arithmetic fixes the digit COUNT of each timing,
 * but a forensic grid search (0..30000 ms @ 1000/500 ms on the 4-tuple,
 * 1000/500/100/10 ms single-cue, length-pruned) found no match, so the
 * remaining freedom (exact values within the digit-count class) cannot be
 * eliminated by implementation alone. Until the owner supplies the
 * reference cue timings (or a regenerated vector set), those assertions
 * are `it.skip`-marked with this reference. The fully-pinned vectors
 * (fixture-0, fixture-4, profile, artifact-manifest) remain hard tests —
 * they already prove the canonicalizer and hash path byte-for-byte.
 */
import { createHash } from "node:crypto";
import { parseEditDocument } from "../parse";
import { canonicalizeDocument } from "../canonicalize";
import { hashDocument, type DigestPort } from "../hash";
import {
  artifactManifest,
  fixtureFour,
  fixtureOne,
  fixtureThree,
  fixtureTwoANfd,
  fixtureTwoB,
  fixtureZero,
  GOLDEN_EXPECTATIONS,
  profileV1,
} from "../__fixtures__/builders";

const nodeDigest: DigestPort = (utf8) => createHash("sha256").update(utf8).digest();

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function parsedDoc(input: unknown): object {
  const r = parseEditDocument(input);
  if (!r.ok) {
    throw new Error(`parseEditDocument rejected fixture: ${JSON.stringify(r.error)}`);
  }
  return r.value as unknown as object;
}

// fixture name → parsed value (lazy; parse errors surface with fixture context)
function valueFor(name: string): object {
  switch (name) {
    case "fixture-0-minimal-silent":
      return parsedDoc(fixtureZero);
    case "fixture-1-arabic-mixed":
      return parsedDoc(fixtureOne);
    case "fixture-2b-nfc-persisted":
      return parsedDoc(fixtureTwoB);
    case "fixture-3-zwj-zwnj":
      return parsedDoc(fixtureThree);
    case "fixture-4-numeric-edge":
      return parsedDoc(fixtureFour);
    case "profile-vertical-1080x1920-v1":
      return profileV1;
    case "artifact-manifest-render":
      return artifactManifest;
    default:
      throw new Error(`No value builder for golden fixture ${name}`);
  }
}

/** Fixtures whose spec table omits cue timings → unresolvable until BLK-011. */
const BLK011_PENDING = new Set([
  "fixture-1-arabic-mixed",
  "fixture-2b-nfc-persisted",
  "fixture-3-zwj-zwnj",
]);

describe("Appendix E golden vectors", () => {
  for (const exp of GOLDEN_EXPECTATIONS) {
    const pending = BLK011_PENDING.has(exp.name);
    const itFn = pending ? it.skip : it;
    itFn(
      `${exp.name}: canonical byte count, worked bytes and SHA-256${
        pending ? " [SKIPPED: BLK-011 — spec omits cue timings]" : ""
      }`,
      () => {
        const value = valueFor(exp.name);
        const bytes = canonicalizeDocument(value);
        expect(bytes.byteLength).toBe(exp.canonicalBytes);
        if (exp.workedCanonical !== undefined) {
          const worked = new TextEncoder().encode(exp.workedCanonical);
          expect(Buffer.from(bytes).toString("utf8")).toBe(exp.workedCanonical);
          expect([...bytes]).toEqual([...worked]);
        }
        expect(sha256Hex(bytes)).toBe(exp.sha256);
      },
    );
  }

  it("hashDocument reproduces the reference SHA-256 for fixture-0", async () => {
    const hash = await hashDocument(parsedDoc(fixtureZero), nodeDigest);
    const exp = GOLDEN_EXPECTATIONS.find((g) => g.name === "fixture-0-minimal-silent");
    expect(exp !== undefined).toBe(true);
    expect(hash).toBe(exp !== undefined ? exp.sha256 : "");
  });

  /**
   * The normative NFD→NFC boundary behavior is asserted WITHOUT relying on
   * the BLK-011-pinned 2b hash: the parsed (NFC) form must canonicalize
   * identically to the directly-NFC document, and the RAW NFD form (what a
   * non-normalizing writer would persist) must differ — it must never be
   * stored or hashed.
   */
  it("NFD input normalizes to NFC at the parse boundary (self-consistent, anchor-free)", () => {
    const parsed2a = canonicalizeDocument(parsedDoc(fixtureTwoANfd));
    const parsed2b = canonicalizeDocument(parsedDoc(fixtureTwoB));
    // 1. Parsing the NFD document yields the NFC-persisted canonical form.
    expect([...parsed2a]).toEqual([...parsed2b]);
    // 2. The raw NFD form (skipping the boundary) canonicalizes differently.
    const rawNfd = canonicalizeDocument(fixtureTwoANfd);
    expect([...rawNfd]).not.toEqual([...parsed2b]);
    // 3. The NFC cue text is exactly "Café" (U+00E9), not "Cafe"+U+0301.
    const doc = parsedDoc(fixtureTwoANfd) as { captions: { cues: Array<{ text: string }> } };
    expect(doc.captions.cues[0]?.text).toBe("Caf\u00e9");
  });
});
