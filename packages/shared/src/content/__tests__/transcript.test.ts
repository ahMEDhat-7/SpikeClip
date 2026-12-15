import {
  TranscriptionResultSchema,
  TranscriptSegmentSchema,
  directionForLanguage,
  parseStoredTranscript,
} from "../transcript";

describe("directionForLanguage", () => {
  it("maps Arabic (all subtags/dialects) to rtl", () => {
    expect(directionForLanguage("ar")).toBe("rtl");
    expect(directionForLanguage("ar-EG")).toBe("rtl");
    expect(directionForLanguage("ar-SA")).toBe("rtl");
    expect(directionForLanguage("AR")).toBe("rtl");
    expect(directionForLanguage("ar_EG")).toBe("rtl");
  });

  it("maps other RTL languages to rtl", () => {
    expect(directionForLanguage("he")).toBe("rtl");
    expect(directionForLanguage("fa-IR")).toBe("rtl");
    expect(directionForLanguage("ur")).toBe("rtl");
  });

  it("maps Latin-script and unknown languages to ltr", () => {
    expect(directionForLanguage("en")).toBe("ltr");
    expect(directionForLanguage("en-US")).toBe("ltr");
    expect(directionForLanguage("fr")).toBe("ltr");
    expect(directionForLanguage("xx")).toBe("ltr");
  });

  it("defaults absent language to ltr", () => {
    expect(directionForLanguage(null)).toBe("ltr");
    expect(directionForLanguage(undefined)).toBe("ltr");
    expect(directionForLanguage("")).toBe("ltr");
  });
});

describe("TranscriptSegmentSchema", () => {
  it("accepts a minimal segment", () => {
    const parsed = TranscriptSegmentSchema.safeParse({ start: 0, end: 1.5, text: "hello" });
    expect(parsed.success).toBe(true);
  });

  it("rejects end <= start", () => {
    expect(TranscriptSegmentSchema.safeParse({ start: 2, end: 2, text: "x" }).success).toBe(false);
    expect(TranscriptSegmentSchema.safeParse({ start: 2, end: 1, text: "x" }).success).toBe(false);
  });

  it("rejects empty or whitespace-only text", () => {
    expect(TranscriptSegmentSchema.safeParse({ start: 0, end: 1, text: "" }).success).toBe(false);
    expect(TranscriptSegmentSchema.safeParse({ start: 0, end: 1, text: "   " }).success).toBe(false);
  });

  it("rejects negative or non-finite timings", () => {
    expect(TranscriptSegmentSchema.safeParse({ start: -1, end: 1, text: "x" }).success).toBe(false);
    expect(TranscriptSegmentSchema.safeParse({ start: 0, end: Number.NaN, text: "x" }).success).toBe(false);
    expect(TranscriptSegmentSchema.safeParse({ start: 0, end: Number.POSITIVE_INFINITY, text: "x" }).success).toBe(false);
  });

  it("carries per-segment language, direction and word timings", () => {
    const parsed = TranscriptSegmentSchema.safeParse({
      start: 0,
      end: 2,
      text: "مرحبا بالعالم",
      language: "ar",
      direction: "rtl",
      words: [{ start: 0, end: 0.4, text: "مرحبا" }],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.direction).toBe("rtl");
      expect(parsed.data.words).toHaveLength(1);
    }
  });

  it("rejects words with end < start", () => {
    expect(
      TranscriptSegmentSchema.safeParse({
        start: 0,
        end: 2,
        text: "x",
        words: [{ start: 1, end: 0.5, text: "x" }],
      }).success,
    ).toBe(false);
  });
});

describe("TranscriptionResultSchema", () => {
  it("accepts a multi-segment bilingual transcript", () => {
    const parsed = TranscriptionResultSchema.safeParse({
      language: "ar",
      segments: [
        { start: 0, end: 1, text: "أهلا" },
        { start: 1, end: 2.5, text: "welcome to the show", language: "en" },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects an empty segment list", () => {
    expect(TranscriptionResultSchema.safeParse({ segments: [] }).success).toBe(false);
  });

  it("rejects a payload without segments", () => {
    expect(TranscriptionResultSchema.safeParse({ language: "en" }).success).toBe(false);
  });
});

describe("parseStoredTranscript", () => {
  const segments = [
    { start: 0, end: 1, text: "أهلا" },
    { start: 1, end: 2.5, text: "welcome back", language: "en" },
  ];

  it("accepts the flat TranscriptSegment[] the worker persists", () => {
    const parsed = parseStoredTranscript(segments);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.segments).toHaveLength(2);
  });

  it("accepts the wrapped TranscriptionResult shape", () => {
    const parsed = parseStoredTranscript({ language: "ar", segments });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.segments[0].text).toBe("أهلا");
  });

  it("rejects a corrupt payload without coercing it", () => {
    const bad = parseStoredTranscript([{ start: "0", end: 1, text: "x" }]);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("start");
  });

  it("rejects null, primitives and empty lists", () => {
    expect(parseStoredTranscript(null).ok).toBe(false);
    expect(parseStoredTranscript("segments").ok).toBe(false);
    expect(parseStoredTranscript([]).ok).toBe(false);
    expect(parseStoredTranscript({ segments: [] }).ok).toBe(false);
  });
});
