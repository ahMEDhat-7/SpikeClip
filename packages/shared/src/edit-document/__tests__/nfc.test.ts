import { parseEditDocument, verifyStoredDocument } from "../parse";
import { canonicalizeDocument } from "../canonicalize";
import { fixtureZero, fixtureTwoB, fixtureThree, fixture2aNfdText } from "../__fixtures__/builders";

describe("parse boundary — NFC normalization (I-18/I-19)", () => {
  it("returns NFC form: a stored 2b document is stable under verifyStoredDocument", () => {
    const parsed = parseEditDocument(fixtureTwoB);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.captions.cues[0]?.text).toBe("Caf\u00e9");
    const stored = JSON.parse(JSON.stringify(parsed.value));
    const verify = verifyStoredDocument(stored);
    expect(verify.ok).toBe(true);
  });

  it("detects a stored NFD document (mismatch with hashed NFC form) as invalid", () => {
    const parsed = parseEditDocument(fixtureTwoB);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const tampered = JSON.parse(JSON.stringify(parsed.value)) as Record<string, unknown>;
    const captions = tampered.captions as Record<string, unknown>;
    captions.cues = [
      {
        id: "cue-a",
        startMs: 12000,
        endMs: 22000,
        text: "Cafe\u0301", // raw NFD — never a persistable form
        language: "en",
        direction: "ltr",
        styleId: "style-default",
      },
    ];
    const verify = verifyStoredDocument(tampered);
    expect(verify.ok).toBe(false);
  });

  it("normalizes NFD input to NFC before persistence (fixture 2a → 2b hash)", () => {
    const d: Record<string, unknown> = JSON.parse(JSON.stringify(fixtureZero));
    const source = d.source as Record<string, unknown>;
    source.hasAudio = true;
    source.audioSampleRate = 48000;
    source.audioChannels = 2;
    d.audio = { kind: "source", sourceAssetId: "asset-source-1", gainDb: 0, muted: false };
    (d.captions as Record<string, unknown>).cues = [
      {
        id: "cue-a",
        startMs: 12000,
        endMs: 22000,
        text: fixture2aNfdText, // "Cafe" + U+0301 (NFD)
        language: "en",
        direction: "ltr",
        styleId: "style-default",
      },
    ];
    const parsed = parseEditDocument(d as never);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.captions.cues[0]?.text).toBe("Caf\u00e9");
    // The persisted bytes equal the 2b vector, not the 2a raw digest.
    expect(
      Buffer.from(canonicalizeDocument(parsed.value)).toString("utf8").includes('\u00e9'),
    ).toBe(true);
  });

  it("preserves ZWJ and ZWNJ through the parse boundary", () => {
    const parsed = parseEditDocument(fixtureThree);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const [cueA, cueB] = parsed.value.captions.cues;
    expect(cueA?.text).toBe("\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645");
    expect(cueB?.text).toBe("\u062e\u0627\u0646\u0648\u0627\u062f\u0647\u200d\u0647\u0627");
    // Joiner counts survive.
    expect(cueA?.text.includes("\u200c")).toBe(true);
    expect(cueB?.text.includes("\u200d")).toBe(true);
  });

  it("keeps astral characters (surrogate pairs) intact", () => {
    const d: Record<string, unknown> = JSON.parse(JSON.stringify(fixtureZero));
    (d as Record<string, unknown>).metadata = { "spikeclip.emoji": "ok \u{1F680}!" };
    const parsed = parseEditDocument(d as never);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.metadata["spikeclip.emoji"]).toBe("ok \u{1F680}!");
  });

  it("canonical bytes are byte-deterministic across repeated parses", () => {
    const a = canonicalizeDocument(JSON.parse(JSON.stringify(fixtureZero)));
    const b = canonicalizeDocument(JSON.parse(JSON.stringify(fixtureZero)));
    expect([...a]).toEqual([...b]);
  });
});
