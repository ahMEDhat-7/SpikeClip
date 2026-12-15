import {
  DEFAULT_STYLE_ID,
  MAX_TRACK_CUES,
  MIN_CUE_DURATION_MS,
  defaultFontFamilyKey,
  generateCuesFromTranscript,
  synthesizeDefaultStyle,
  wrapCaptionLines,
} from "../captions";
import type { TranscriptSegment } from "../transcript";
import { FONT_MAP, getFontForText, isArabicText } from "../../constants";
import { fixtureZero } from "../../edit-document/__fixtures__/builders";
import { validateInvariants } from "../../edit-document/invariants";
import { CaptionStyleSchema, CaptionTrackSchema } from "../../edit-document/schema";

/** Transcript times are seconds (see TranscriptSegmentSchema). */
function segment(overrides: Partial<TranscriptSegment> & Pick<TranscriptSegment, "text">): TranscriptSegment {
  return {
    start: 0,
    end: 2,
    language: "en",
    ...overrides,
  };
}

describe("wrapCaptionLines", () => {
  it("greedy-wraps on word boundaries and never splits a word", () => {
    const lines = wrapCaptionLines("one two three four five six", 13);
    expect(lines).toEqual(["one two three", "four five six"]);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(13);
  });

  it("keeps an over-long word intact on its own line", () => {
    const lines = wrapCaptionLines("supercalifragilistic short", 10);
    expect(lines).toEqual(["supercalifragilistic", "short"]);
  });

  it("treats existing newlines as hard breaks", () => {
    expect(wrapCaptionLines("first line\nsecond line", 64)).toEqual(["first line", "second line"]);
  });

  it("clamps an out-of-range budget into the schema-safe range", () => {
    expect(wrapCaptionLines("a b c d e f g h", 0).every((l) => l.length <= 8)).toBe(true);
    expect(wrapCaptionLines("a b c d e f g h", 9999).length).toBe(1);
  });

  it("drops empty paragraphs instead of emitting blank lines", () => {
    expect(wrapCaptionLines("  \n  ", 20)).toEqual([]);
  });
});

describe("synthesizeDefaultStyle", () => {
  it("uses the Arabic bundled face for Arabic and Inter otherwise", () => {
    expect(synthesizeDefaultStyle("ar").fontFamilyKey).toBe("noto-sans-arabic");
    expect(synthesizeDefaultStyle("en").fontFamilyKey).toBe("inter");
    expect(defaultFontFamilyKey("ar")).toBe("noto-sans-arabic");
    expect(defaultFontFamilyKey("und")).toBe("inter");
  });

  it("is valid against the caption style schema", () => {
    expect(CaptionStyleSchema.safeParse(synthesizeDefaultStyle("ar")).success).toBe(true);
    expect(CaptionStyleSchema.safeParse(synthesizeDefaultStyle("en")).success).toBe(true);
  });
});

describe("getFontForText (B2 — Arabic never falls back to a Latin face)", () => {
  it("selects an Arabic-capable face for Arabic text regardless of the request", () => {
    expect(getFontForText("مرحبا بالعالم", "inter")).toBe(FONT_MAP["noto-arabic"]);
    expect(getFontForText("مرحبا بالعالم", "impact")).toBe(FONT_MAP["noto-arabic"]);
    expect(getFontForText("مرحبا بالعالم")).toBe(FONT_MAP["noto-arabic"]);
  });

  it("keeps an explicitly requested Arabic face", () => {
    expect(getFontForText("مرحبا", "noto-kufi")).toBe(FONT_MAP["noto-kufi"]);
    expect(getFontForText("مرحبا", "noto-naskh")).toBe(FONT_MAP["noto-naskh"]);
  });

  it("leaves Latin selection unchanged", () => {
    expect(getFontForText("hello", "inter")).toBe(FONT_MAP.inter);
    expect(getFontForText("hello")).toBe(FONT_MAP.inter);
    expect(getFontForText("hello", "impact")).toBe(FONT_MAP.impact);
    expect(getFontForText("hello", "not-a-font")).toBe(FONT_MAP.inter);
  });

  it("detects Arabic inside mixed-direction text", () => {
    expect(isArabicText("hello")).toBe(false);
    expect(isArabicText("hello مرحبا")).toBe(true);
  });
});

describe("generateCuesFromTranscript", () => {
  it("produces a schema-valid track with even, non-overlapping timing", () => {
    const track = generateCuesFromTranscript([
      segment({ text: "hello world", start: 1, end: 3 }),
      segment({ text: "second segment", start: 3, end: 5 }),
    ]);

    expect(track.defaultStyleId).toBe(DEFAULT_STYLE_ID);
    expect(track.cues).toHaveLength(2);
    expect(CaptionTrackSchema.safeParse(track).success).toBe(true);

    const [first, second] = track.cues;
    expect(first.startMs).toBe(1000);
    expect(first.endMs).toBe(3000);
    expect(second.startMs).toBe(3000);
    expect(second.endMs).toBe(5000);
    expect(second.startMs).toBeGreaterThanOrEqual(first.endMs);
  });

  it("splits long segments into readable chunks without splitting words", () => {
    const track = generateCuesFromTranscript([
      segment({
        text: "this sentence is definitely long enough to require several separate caption cues",
        start: 0,
        end: 12,
      }),
    ]);

    expect(track.cues.length).toBeGreaterThan(1);
    for (const cue of track.cues) {
      expect(cue.text.length).toBeLessThanOrEqual(30);
      expect(cue.text).not.toMatch(/^\s|\s$/);
      expect(cue.endMs).toBeGreaterThan(cue.startMs);
    }
    const reassembled = track.cues.map((c) => c.text).join(" ");
    expect(reassembled).toBe(
      "this sentence is definitely long enough to require several separate caption cues"
    );
  });

  it("derives direction and font from the transcript language, not the text", () => {
    const track = generateCuesFromTranscript([
      segment({ text: "Arabic text", language: "ar", start: 0, end: 2 }),
      segment({ text: "نص عربي", language: "en", start: 2, end: 4 }),
    ]);

    expect(track.cues[0].direction).toBe("rtl");
    expect(track.cues[0].language).toBe("ar");
    // The style is chosen from the dominant language (Arabic wins here).
    expect(track.styles[0].fontFamilyKey).toBe("noto-sans-arabic");
    // Direction follows the cue's own language even when the text disagrees.
    expect(track.cues[1].direction).toBe("ltr");
    expect(track.cues[1].language).toBe("en");
  });

  it("honours an explicit provider direction over the language default", () => {
    const track = generateCuesFromTranscript([
      segment({ text: "mixed", language: "en", direction: "rtl", start: 0, end: 2 }),
    ]);
    expect(track.cues[0].direction).toBe("rtl");
  });

  it("maps non ar/en languages onto the und cue language", () => {
    const track = generateCuesFromTranscript([
      segment({ text: "shalom", language: "he", start: 0, end: 2 }),
    ]);
    expect(track.cues[0].language).toBe("und");
    expect(track.cues[0].direction).toBe("rtl");
  });

  it("skips degenerate segments instead of emitting zero-length cues", () => {
    const track = generateCuesFromTranscript([
      segment({ text: "valid", start: 1, end: 1 }),
      segment({ text: "kept", start: 1, end: 3 }),
    ]);

    expect(track.cues).toHaveLength(1);
    expect(track.cues[0].text).toBe("kept");
  });

  it("collapses a window too short for one cue per chunk", () => {
    const track = generateCuesFromTranscript([
      segment({ text: "a very long sentence that would otherwise need many cues", start: 0, end: 0.3 }),
    ]);

    expect(track.cues).toHaveLength(1);
    expect(track.cues[0].endMs - track.cues[0].startMs).toBeGreaterThan(0);
    expect(track.cues[0].endMs - track.cues[0].startMs).toBeLessThanOrEqual(300);
  });

  it("enforces monotonic, non-overlapping timing for unsorted input", () => {
    const track = generateCuesFromTranscript([
      segment({ text: "later", start: 4, end: 6 }),
      segment({ text: "earlier", start: 1, end: 5 }),
    ]);

    let previousEnd = 0;
    for (const cue of track.cues) {
      expect(cue.startMs).toBeGreaterThanOrEqual(previousEnd);
      expect(cue.endMs).toBeGreaterThan(cue.startMs);
      previousEnd = cue.endMs;
    }
  });

  it("is deterministic for the same input", () => {
    const segments = [segment({ text: "repeatable output", start: 0, end: 3 })];
    expect(generateCuesFromTranscript(segments)).toEqual(generateCuesFromTranscript(segments));
  });

  it("honours the cue cap", () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      segment({ text: `chunk number ${i}`, start: i, end: i + 1 })
    );
    expect(generateCuesFromTranscript(many, { maxCues: 5 }).cues).toHaveLength(5);
    expect(MAX_TRACK_CUES).toBe(1000);
  });

  it("generates a track that passes edit-document invariants", () => {
    const track = generateCuesFromTranscript([
      segment({ text: "مرحبا بالعالم من سبايكليب", language: "ar", start: 0.5, end: 4.5 }),
      segment({ text: "an english follow-up line", language: "en", start: 4.5, end: 8 }),
    ]);

    // fixtureZero spans 30 000 ms, so every generated cue must fit inside it.
    const document = { ...fixtureZero, captions: track };
    expect(validateInvariants(document)).toBeNull();
    expect(MIN_CUE_DURATION_MS).toBeGreaterThan(0);
  });
});
