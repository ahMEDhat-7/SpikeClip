/**
 * TEST-CAPTIONS-ASS + TEST-CAPTIONS-DIRECTION (M1-07, test plan §4).
 *
 * - ASS      — `PlayResX`/`PlayResY`; escaping of `{`, `}`, `\`, CR/LF;
 *              user override blocks neutralised; wrap width from
 *              `safeArea.caption` and the `maxLineChars` limit; clamped
 *              floor/ceil cue times; alignment codes; colour conversion;
 *              determinism; the closed failure set (I-27, §10.3).
 * - DIRECTION — cue `direction` (D7) is inert in libass 0.17.5: leading
 *              RLM/LRM marks were probed and produced byte-identical
 *              frames, and v1 styles are centre-only, so direction cannot
 *              change alignment either. The assertion below pins that
 *              finding so a future change is deliberate.
 *
 * `goldenAss` is the exact byte output of this implementation for
 * `fixtureOne`, reviewed against spec §10.3's five requirements; it is
 * pinned so any serializer change is test-visible.
 */
import { RENDER_PROFILES } from "../profiles";
import {
  writeAss,
  PLAY_RES_X,
  PLAY_RES_Y,
  ASS_STYLE_FORMAT,
  ASS_EVENT_FORMAT,
  AssSerializationError,
} from "../captions/ass";
import { fixtureOne, fixtureThree, styleAr, styleDefault, styleEn } from "../__fixtures__/builders";
import type { CaptionCue, CaptionStyle } from "../schema";

const profile = RENDER_PROFILES["vertical-1080x1920"][1];

// ── helpers ──────────────────────────────────────────────────────────────────

interface Dialogue {
  readonly start: string;
  readonly end: string;
  readonly style: string;
  readonly text: string;
}

function dialogues(ass: string): Dialogue[] {
  const out: Dialogue[] = [];
  for (const line of ass.split("\n")) {
    if (!line.startsWith("Dialogue: ")) continue;
    const parts = line.slice("Dialogue: ".length).split(",");
    if (parts.length < 10) throw new Error(`malformed Dialogue line: ${line}`);
    out.push({
      start: (parts[1] ?? "").trim(),
      end: (parts[2] ?? "").trim(),
      style: (parts[3] ?? "").trim(),
      text: parts.slice(9).join(","),
    });
  }
  return out;
}

function styleLines(ass: string): string[] {
  return ass.split("\n").filter((l) => l.startsWith("Style: "));
}

/**
 * Parse escaped ASS `Text` back into visual lines.
 *
 * A real ASS reader consumes `\\`, `\{`, `\}` as literal pairs *before*
 * looking for `\N`, so a literal `\\N` in the source must never be mistaken
 * for a line break — this parser mirrors that order.
 */
function visualLines(text: string): string[] {
  const withoutAnchor = text.replace(/^\{\\pos\(-?\d+,-?\d+\)\}/u, "");
  const lines: string[] = [];
  let current = "";
  for (let i = 0; i < withoutAnchor.length; i++) {
    const ch = withoutAnchor[i];
    if (ch !== "\\") {
      current += ch;
      continue;
    }
    const next = withoutAnchor[i + 1];
    if (next === "\\") {
      current += "\\";
      i++;
    } else if (next === "{") {
      current += "{";
      i++;
    } else if (next === "}") {
      current += "}";
      i++;
    } else if (next === "N") {
      lines.push(current);
      current = "";
      i++;
    } else {
      current += ch; // not a legal pair — keep it visible for assertions
    }
  }
  lines.push(current);
  return lines;
}

/** Decode one already-split visual line (no line breaks remain). */
function decodeLine(text: string): string {
  return visualLines(text).join("\n");
}

function cue(over: Partial<CaptionCue>): CaptionCue {
  return {
    id: "cue-1",
    startMs: 1000,
    endMs: 2000,
    text: "hello",
    language: "en",
    direction: "ltr",
    styleId: "style-default",
    ...over,
  };
}

const expectThrows = (fn: () => unknown): void => {
  let thrown: unknown = null;
  try {
    fn();
  } catch (e) {
    thrown = e;
  }
  expect(thrown).toBeInstanceOf(AssSerializationError);
  // Fail closed: the message must not carry a path, key or internal detail.
  const message = thrown instanceof Error ? thrown.message : "";
  expect(message).not.toMatch(/[/\\]/u);
  expect(message.length).toBeGreaterThan(0);
};

// ── TEST-CAPTIONS-ASS ────────────────────────────────────────────────────────

describe("TEST-CAPTIONS-ASS", () => {
  it("sets PlayResX/PlayResY to the v1 design space (§10.3.2)", () => {
    const ass = writeAss([], [styleDefault], profile);
    expect(PLAY_RES_X).toBe(1080);
    expect(PLAY_RES_Y).toBe(1920);
    expect(ass).toContain("PlayResX: 1080\n");
    expect(ass).toContain("PlayResY: 1920\n");
    expect(ass).toContain(`PlayResX: ${PLAY_RES_X}\n`);
    expect(ass).toContain(`PlayResY: ${PLAY_RES_Y}\n`);
  });

  it("emits one Style per style and one Dialogue per cue, with the declared formats", () => {
    const ass = writeAss(fixtureOne.captions.cues, fixtureOne.captions.styles, profile);
    expect(styleLines(ass)).toHaveLength(fixtureOne.captions.styles.length);
    expect(dialogues(ass)).toHaveLength(fixtureOne.captions.cues.length);
    expect(ass).toContain(`${ASS_STYLE_FORMAT}\n`);
    expect(ass).toContain(`${ASS_EVENT_FORMAT}\n`);
    expect(ass).toContain("[Script Info]\n");
    expect(ass).toContain("[V4+ Styles]\n");
    expect(ass).toContain("[Events]\n");
  });

  it("produces byte-identical output for equal input (deterministic)", () => {
    const a = writeAss(fixtureOne.captions.cues, fixtureOne.captions.styles, profile);
    const b = writeAss(fixtureOne.captions.cues, fixtureOne.captions.styles, profile);
    expect(a).toBe(b);
    expect(a.endsWith("\n")).toBe(true);
    expect(a).not.toContain("\r");
  });

  it("pins the golden ASS for fixture-1 (Arabic + English cues)", () => {
    const golden = [
      "[Script Info]",
      "ScriptType: v4.00+",
      "PlayResX: 1080",
      "PlayResY: 1920",
      "WrapStyle: 0",
      "ScaledBorderAndShadow: yes",
      "",
      "[V4+ Styles]",
      ASS_STYLE_FORMAT,
      "Style: style-ar,Noto Sans Arabic,60,&HFFFFFF&,&HFFFFFF&,&H000000&,&H000000&,0,0,0,0,100,100,0,0,1,4,0,2,65,65,154,1",
      "Style: style-en,Inter Variable,64,&HFFFFFF&,&HFFFFFF&,&H000000&,&H000000&,0,0,0,0,100,100,0,0,1,4,0,2,65,65,154,1",
      "",
      "[Events]",
      ASS_EVENT_FORMAT,
      "Dialogue: 0,0:00:08.00,0:00:15.00,style-ar,,0,0,0,,مرحبا بكم في SpikeClip، نبدأ\\Nالآن.",
      "Dialogue: 0,0:00:15.00,0:00:22.00,style-ar,,0,0,0,,This part is English, then نعود\\Nللعربية.",
      "",
    ].join("\n");
    expect(writeAss(fixtureOne.captions.cues, fixtureOne.captions.styles, profile)).toBe(golden);
  });

  // — escaping (§10.3.1, I-27, CP-21, M-09) —

  it("escapes `\\`, `{` and `}` so override blocks and drawing commands become literal text", () => {
    const hostile = String.raw`before {\an1} {\p1}M 0 0 L100 100{\p0} \pos(10,20) \N after \{brace\}`;
    // Wrap disabled (maxLineChars beyond the text) so line splitting cannot
    // confound the escaping assertions.
    const style: CaptionStyle = { ...styleDefault, maxLineChars: 512 };
    const ass = writeAss([cue({ text: hostile })], [style], profile);
    const lines = visualLines(dialogues(ass)[0]?.text ?? "");
    expect(lines).toHaveLength(1);
    // Decoded back to exactly the original characters: nothing was lost,
    // nothing was interpreted.
    expect(lines[0]).toBe(hostile);
    // The raw emitted text carries no unescaped `{`/`}` …
    const raw = dialogues(ass)[0]?.text ?? "";
    expect(raw).not.toMatch(/[^\\][{}]/u);
    // … and every backslash is the start of a legal pair (`\\`, `\{`, `\}`)
    // or the serializer's own `\N` — never a lone one. Pairs are consumed so
    // the second `\` of `\\` is not re-examined as a new escape.
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] !== "\\") continue;
      const next = raw[i + 1];
      expect(["\\", "{", "}", "N"]).toContain(next);
      if (next === "\\") i++; // consume the literal backslash
    }
  });

  it("turns CR, LF, CRLF and U+2028/U+2029 into `\\N` and strips other control characters", () => {
    const ass = writeAss([cue({ text: "a\r\nb\rc\nd\u2028e\u2001f\u0001g\u007fh" })], [styleDefault], profile);
    const raw = dialogues(ass)[0]?.text ?? "";
    // Four source line breaks (CRLF counts once) → four `\N` → five parts.
    expect(raw.split("\\N")).toHaveLength(5);
    expect(raw.split("\\N")).toEqual(["a", "b", "c", "d", "e fgh"]);
    // Non-whitespace controls (C0, DEL) are gone entirely.
    expect(raw).not.toContain("\u0001");
    expect(raw).not.toContain("\u007f");
    // U+2001 is a space, not a control: it survives as a plain space
    // (word-wrap normalises it), it is never stripped.
    expect(raw).toContain("e fgh");
    expect(raw).not.toContain("\u2001");
  });

  it("preserves ZWJ/ZWNJ through serialization (PROP-08)", () => {
    const zwjText = fixtureThree.captions.cues[0]?.text ?? "";
    expect(zwjText).toContain("\u200c");
    const ass = writeAss(fixtureThree.captions.cues, fixtureThree.captions.styles, profile);
    const raw = dialogues(ass)[0]?.text ?? "";
    expect(raw).toContain("\u200c");
    expect(decodeLine(raw)).toBe(zwjText);
  });

  // — wrap width (§10.3.2) —

  it("derives wrap width from safeArea.caption: MarginL 65 / MarginR 65", () => {
    const ass = writeAss([], [styleDefault], profile);
    const line = styleLines(ass)[0] ?? "";
    // ..., Alignment, MarginL, MarginR, MarginV, Encoding
    const fields = line.slice("Style: ".length).split(",");
    const alignment = Number(fields[18]);
    const marginL = Number(fields[19]);
    const marginR = Number(fields[20]);
    const marginV = Number(fields[21]);
    expect(alignment).toBe(2); // bottom-center → \an2
    expect(marginL).toBe(Math.ceil(profile.safeArea.caption.x * PLAY_RES_X));
    expect(marginR).toBe(Math.ceil((1 - profile.safeArea.caption.x - profile.safeArea.caption.width) * PLAY_RES_X));
    expect(marginL).toBe(65);
    expect(marginR).toBe(65);
    expect(marginV).toBe(Math.ceil((1 - profile.safeArea.caption.y - profile.safeArea.caption.height) * PLAY_RES_Y));
    expect(marginV).toBe(154);
  });

  it("never emits a visual line longer than maxLineChars, counted in code points", () => {
    const long = "The quick brown fox jumps over the lazy dog again and again while the encoder keeps counting every single glyph";
    for (const max of [8, 32, 64]) {
      const style: CaptionStyle = { ...styleDefault, maxLineChars: max };
      const ass = writeAss([cue({ text: long })], [style], profile);
      for (const line of visualLines(dialogues(ass)[0]?.text ?? "")) {
        expect(Array.from(line).length).toBeLessThanOrEqual(max);
      }
    }
  });

  it("wraps a single over-long token by hard split without losing characters", () => {
    const token = "x".repeat(100);
    const style: CaptionStyle = { ...styleDefault, maxLineChars: 8 };
    const ass = writeAss([cue({ text: token })], [style], profile);
    const lines = visualLines(dialogues(ass)[0]?.text ?? "");
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join("")).toBe(token);
    for (const line of lines) expect(Array.from(line).length).toBeLessThanOrEqual(8);
  });

  it("keeps explicit source line breaks as separate visual lines", () => {
    const ass = writeAss([cue({ text: "one\ntwo" })], [styleDefault], profile);
    expect(visualLines(dialogues(ass)[0]?.text ?? "")).toEqual(["one", "two"]);
  });

  // — cue times (§10.3.4) —

  it("floors the start and ceils the end, in `H:MM:SS.CC`", () => {
    const ass = writeAss([cue({ startMs: 8123, endMs: 15999 })], [styleDefault], profile);
    const d = dialogues(ass)[0];
    expect(d?.start).toBe("0:00:08.12");
    expect(d?.end).toBe("0:00:16.00");
  });

  it("clamps cue times into [0, maxDurationMs]", () => {
    const ass = writeAss(
      [cue({ startMs: 0, endMs: profile.maxDurationMs }), cue({ id: "cue-2", startMs: 0, endMs: 5000 })],
      [styleDefault],
      profile,
    );
    const first = dialogues(ass)[0];
    expect(first?.start).toBe("0:00:00.00");
    expect(first?.end).toBe("0:01:30.00");
    // floor/ceil can never collapse a non-empty cue to zero duration.
    const second = dialogues(ass)[1];
    expect(second?.start).toBe("0:00:00.00");
    expect(second?.end).toBe("0:00:05.00");
  });

  it("keeps a 1 ms cue non-empty after centisecond quantization", () => {
    const ass = writeAss([cue({ startMs: 1004, endMs: 1005 })], [styleDefault], profile);
    const d = dialogues(ass)[0];
    // 1004 ms floors to 100 centis (0:00:01.00); 1005 ms ceils to 101
    // (0:00:01.01). floor/ceil guarantees a non-zero duration.
    expect(d?.start).toBe("0:00:01.00");
    expect(d?.end).toBe("0:00:01.01");
    expect(d?.start === d?.end).toBe(false);
  });

  // — alignment and colour (§10.3.4) —

  it("maps alignment to ASS numpad codes 2 / 5 / 8", () => {
    const codes = (alignment: CaptionStyle["alignment"]): string => {
      const style: CaptionStyle = { ...styleDefault, alignment };
      const ass = writeAss([], [style], profile);
      return (styleLines(ass)[0] ?? "").split(",")[18] ?? "";
    };
    expect(codes("bottom-center")).toBe("2");
    expect(codes("center")).toBe("5");
    expect(codes("top-center")).toBe("8");
  });

  it("positions `center` with a server-generated \\pos (libass ignores MarginV for \\an5)", () => {
    const style: CaptionStyle = { ...styleDefault, alignment: "center" };
    const ass = writeAss([cue({ text: "centred" })], [style], profile);
    const raw = dialogues(ass)[0]?.text ?? "";
    const cx = Math.round((profile.safeArea.caption.x + profile.safeArea.caption.width / 2) * PLAY_RES_X);
    const cy = Math.round((profile.safeArea.caption.y + profile.safeArea.caption.height / 2) * PLAY_RES_Y);
    expect(raw.startsWith(`{\\pos(${cx},${cy})}`)).toBe(true);
    expect(cx).toBe(540);
    expect(cy).toBe(1498);
    // MarginV must be 0 for \an5 — it is ignored, so a non-zero value would
    // be misleading rather than effective.
    expect((styleLines(ass)[0] ?? "").split(",")[21]).toBe("0");
    // The anchor is emitted before the escaped text and is never escaped itself.
    expect(raw).toContain("centred");
  });

  it("converts #RRGGBB to &HBBGGRR& for primary and outline colours", () => {
    const style: CaptionStyle = {
      ...styleDefault,
      primaryColor: "#FF8000",
      outlineColor: "#001020",
    };
    const ass = writeAss([], [style], profile);
    const fields = (styleLines(ass)[0] ?? "").slice("Style: ".length).split(",");
    expect(fields[3]).toBe("&H0080FF&"); // PrimaryColour
    expect(fields[4]).toBe("&H0080FF&"); // SecondaryColour
    expect(fields[5]).toBe("&H201000&"); // OutlineColour
    expect(fields[6]).toBe("&H201000&"); // BackColour
  });

  it("emits Bold/Italic as -1/0 and BorderStyle/Outline/Shadow from the style", () => {
    const style: CaptionStyle = { ...styleDefault, bold: true, italic: true, outlineWidthPx: 6 };
    const fields = (styleLines(writeAss([], [style], profile))[0] ?? "").slice("Style: ".length).split(",");
    // Name 0, Fontname 1, Fontsize 2, Primary 3, Secondary 4, OutlineColour 5,
    // BackColour 6, Bold 7, Italic 8, … BorderStyle 15, Outline 16, Shadow 17.
    expect(fields[7]).toBe("-1"); // Bold
    expect(fields[8]).toBe("-1"); // Italic
    expect(fields[15]).toBe("1"); // BorderStyle
    expect(fields[16]).toBe("6"); // Outline
    expect(fields[17]).toBe("0"); // Shadow
  });

  it("references only the bundled family name — never a path (§10.3.3)", () => {
    const ass = writeAss(fixtureOne.captions.cues, fixtureOne.captions.styles, profile);
    expect(ass).toContain("Style: style-ar,Noto Sans Arabic,");
    expect(ass).toContain("Style: style-en,Inter Variable,");
    expect(ass).not.toContain("/");
    expect(ass).not.toContain(".ttf");
    expect(ass).not.toContain("..");
  });

  it("serializes a document with zero cues to a valid, empty script", () => {
    const ass = writeAss([], [styleDefault], profile);
    expect(dialogues(ass)).toHaveLength(0);
    expect(styleLines(ass)).toHaveLength(1);
    expect(ass).toContain("[Events]\n");
  });

  // — failure paths (fail closed) —

  it("rejects a cue whose styleId does not resolve", () => {
    expectThrows(() => writeAss([cue({ styleId: "style-missing" })], [styleDefault], profile));
  });

  it("rejects duplicate style IDs", () => {
    expectThrows(() => writeAss([], [styleDefault, { ...styleDefault }], profile));
  });

  it("rejects a style ID that is not a valid D1 identifier", () => {
    expectThrows(() => writeAss([], [{ ...styleDefault, id: "../escape" }], profile));
  });

  it("rejects a malformed colour", () => {
    expectThrows(() => writeAss([], [{ ...styleDefault, primaryColor: "#ffffff" }], profile));
    expectThrows(() => writeAss([], [{ ...styleDefault, outlineColor: "red" }], profile));
  });

  it("rejects a non-integer font size or outline width", () => {
    expectThrows(() => writeAss([], [{ ...styleDefault, fontSizePx: 64.5 }], profile));
    expectThrows(() => writeAss([], [{ ...styleDefault, outlineWidthPx: -1 }], profile));
  });

  it("rejects a non-positive wrap width", () => {
    expectThrows(() => writeAss([cue({})], [{ ...styleDefault, maxLineChars: 0 }], profile));
  });

  it("rejects a design space other than 1080x1920", () => {
    const wide = { ...profile, width: 2160, height: 3840 } as unknown as typeof profile;
    expectThrows(() => writeAss([], [styleDefault], wide));
  });
});

// ── TEST-CAPTIONS-DIRECTION ──────────────────────────────────────────────────

describe("TEST-CAPTIONS-DIRECTION", () => {
  it("produces identical bytes for cues that differ only in direction (D7, inert in libass)", () => {
    const base = cue({ id: "cue-ltr", text: "123 hello world", direction: "ltr" });
    const flipped = cue({ id: "cue-ltr", text: "123 hello world", direction: "rtl" });
    const ltr = writeAss([base], [styleDefault], profile);
    const rtl = writeAss([flipped], [styleDefault], profile);
    expect(rtl).toBe(ltr);
    // The renderer never guesses: the field is still mandatory and the
    // adapter rejects a missing direction (M1-04 `MISSING_DIRECTION`),
    // and `language` stays provenance-only (§10.1).
    expect(base.direction).toBe("ltr");
    expect(flipped.direction).toBe("rtl");
  });

  it("keeps RTL and LTR cues byte-stable for the same visible text", () => {
    const rtl = writeAss([cue({ text: "مرحبا", direction: "rtl", language: "ar" })], [styleDefault, styleAr], profile);
    const ltr = writeAss([cue({ text: "مرحبا", direction: "ltr", language: "ar" })], [styleDefault, styleAr], profile);
    expect(ltr).toBe(rtl);
    expect(rtl).toContain("مرحبا");
  });
});
