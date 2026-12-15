import {
  ASS_PLAY_RES_X,
  ASS_PLAY_RES_Y,
  assColor,
  assLineBudget,
  assPosition,
  assTime,
  buildAssSubtitles,
  escapeAssText,
  legacyFontFamilyKey,
} from "../caption-ass";
import type { CaptionOverlay } from "../../../domain/services/video-processor";

function caption(overrides: Partial<CaptionOverlay> & Pick<CaptionOverlay, "text">): CaptionOverlay {
  return {
    font: "inter",
    size: 48,
    color: "#FFFFFF",
    position: "center",
    animation: "none",
    ...overrides,
  };
}

describe("assTime", () => {
  it("formats seconds as H:MM:SS.cc", () => {
    expect(assTime(0)).toBe("0:00:00.00");
    expect(assTime(65.5)).toBe("0:01:05.50");
    expect(assTime(3661.25)).toBe("1:01:01.25");
  });

  it("clamps negative input to zero", () => {
    expect(assTime(-3)).toBe("0:00:00.00");
  });
});

describe("assColor", () => {
  it("converts #RRGGBB to ASS &HBBGGRR&", () => {
    expect(assColor("#FFFFFF")).toBe("&HFFFFFF&");
    expect(assColor("#000000")).toBe("&H000000&");
    expect(assColor("#FF0000")).toBe("&H0000FF&");
    expect(assColor("336699")).toBe("&H996633&");
  });

  it("fails closed to white on malformed input", () => {
    expect(assColor("nope")).toBe("&HFFFFFF&");
    expect(assColor("#12345")).toBe("&HFFFFFF&");
  });

  it("encodes opacity into the ASS alpha byte", () => {
    const ass = buildAssSubtitles([
      caption({ text: "ghost", opacity: 0.5, startFrame: 0, endFrame: 30 }),
    ]);
    const styleLine = ass.split("\n").find((line) => line.startsWith("Style: "));
    // 50% opacity → alpha byte 0x80 (00 opaque … FF transparent).
    expect(styleLine?.split(",")[3]).toBe("&H80FFFFFF");
  });
});

describe("escapeAssText", () => {
  it("escapes ASS override braces and backslashes", () => {
    expect(escapeAssText("a {\\b} b")).toBe("a \\{\\\\b\\} b");
  });

  it("converts newlines to the ASS line-break token", () => {
    expect(escapeAssText("one\ntwo")).toBe("one\\Ntwo");
    expect(escapeAssText("one\r\ntwo")).toBe("one\\Ntwo");
  });
});

describe("legacyFontFamilyKey", () => {
  it("forces the Arabic bundled face for Arabic text", () => {
    expect(legacyFontFamilyKey("مرحبا", "inter")).toBe("noto-sans-arabic");
    expect(legacyFontFamilyKey("hello مرحبا world", "impact")).toBe("noto-sans-arabic");
    expect(legacyFontFamilyKey("hello", "noto-arabic")).toBe("noto-sans-arabic");
  });

  it("uses Inter for Latin text", () => {
    expect(legacyFontFamilyKey("hello", "impact")).toBe("inter");
    expect(legacyFontFamilyKey("hello")).toBe("inter");
  });
});

describe("assLineBudget", () => {
  it("scales with font size and stays schema-safe", () => {
    expect(assLineBudget(24)).toBeGreaterThan(assLineBudget(64));
    expect(assLineBudget(24)).toBeLessThanOrEqual(64);
    expect(assLineBudget(100_000)).toBeGreaterThanOrEqual(8);
  });
});

describe("assPosition", () => {
  it("maps legacy positions onto ASS alignments", () => {
    expect(assPosition(caption({ text: "x", position: "top" })).alignment).toBe(8);
    expect(assPosition(caption({ text: "x", position: "bottom" })).alignment).toBe(2);
    expect(assPosition(caption({ text: "x", position: "center" })).alignment).toBe(5);
  });

  it("uses an explicit \\pos for percentage placement", () => {
    const positioned = assPosition(caption({ text: "x", x: 50, y: 25 }));
    expect(positioned.alignment).toBe(5);
    expect(positioned.posOverride).toBe(`\\pos(${Math.round(ASS_PLAY_RES_X / 2)},${Math.round(ASS_PLAY_RES_Y / 4)})`);
  });
});

describe("buildAssSubtitles", () => {
  it("emits a complete ASS document with header, styles and events", () => {
    const ass = buildAssSubtitles([
      caption({ text: "hello world", startFrame: 0, endFrame: 60 }),
    ]);

    expect(ass).toContain("[Script Info]");
    expect(ass).toContain(`PlayResX: ${ASS_PLAY_RES_X}`);
    expect(ass).toContain(`PlayResY: ${ASS_PLAY_RES_Y}`);
    expect(ass).toContain("[V4+ Styles]");
    expect(ass).toContain("[Events]");
    expect(ass).toContain("Dialogue: 0,0:00:00.00,0:00:02.00,");
    expect(ass).toContain("hello world");
  });

  it("selects the Arabic bundled family for Arabic captions", () => {
    const ass = buildAssSubtitles([
      caption({ text: "مرحبا بالعالم", font: "inter", startFrame: 0, endFrame: 30 }),
    ]);

    expect(ass).toContain("Noto Sans Arabic");
    expect(ass).not.toContain("Inter Variable");
  });

  it("deduplicates identical styles into a single style line", () => {
    const ass = buildAssSubtitles([
      caption({ text: "first", startFrame: 0, endFrame: 30 }),
      caption({ text: "second", startFrame: 30, endFrame: 60 }),
    ]);

    expect(ass.match(/^Style: /gm)).toHaveLength(1);
    expect(ass.match(/^Dialogue: /gm)).toHaveLength(2);
  });

  it("keeps mixed-direction documents on separate styles", () => {
    const ass = buildAssSubtitles([
      caption({ text: "latin", startFrame: 0, endFrame: 30 }),
      caption({ text: "عربي", startFrame: 30, endFrame: 60 }),
    ]);

    expect(ass).toContain("Inter Variable");
    expect(ass).toContain("Noto Sans Arabic");
    expect(ass.match(/^Style: /gm)).toHaveLength(2);
  });

  it("wraps long captions instead of letting them run off-frame", () => {
    const ass = buildAssSubtitles([
      caption({
        text: "this caption is far longer than one line could ever reasonably display on screen",
        startFrame: 0,
        endFrame: 90,
      }),
    ]);

    const dialogue = ass.split("\n").find((line) => line.startsWith("Dialogue: "));
    expect(dialogue).toBeDefined();
    expect(dialogue).toContain("\\N");
  });

  it("maps the fade animation onto the ASS fade tag", () => {
    const ass = buildAssSubtitles([
      caption({ text: "fading", animation: "fade", startFrame: 0, endFrame: 30 }),
    ]);
    expect(ass).toContain("{\\fad(200,200)}");
  });

  it("uses BorderStyle 3 when a background box is enabled", () => {
    const ass = buildAssSubtitles([
      caption({ text: "boxed", backgroundEnabled: true, backgroundColor: "#000000", startFrame: 0, endFrame: 30 }),
    ]);
    const styleLine = ass.split("\n").find((line) => line.startsWith("Style: "));
    expect(styleLine).toBeDefined();
    // BorderStyle is field 16 of the style line (index 15 after "Style: Name").
    expect(styleLine?.split(",")[15]).toBe("3");
  });

  it("skips captions with blank text", () => {
    const ass = buildAssSubtitles([
      caption({ text: "   ", startFrame: 0, endFrame: 30 }),
      caption({ text: "kept", startFrame: 30, endFrame: 60 }),
    ]);
    expect(ass.match(/^Dialogue: /gm)).toHaveLength(1);
  });

  it("never emits an event that starts after it ends", () => {
    const ass = buildAssSubtitles([
      caption({ text: "x", startFrame: 60, endFrame: 60 }),
      caption({ text: "y", startFrame: 0, endFrame: 0 }),
    ]);
    for (const line of ass.split("\n").filter((l) => l.startsWith("Dialogue: "))) {
      const [, start, end] = line.split(",");
      expect(start).toBeDefined();
      expect(end).toBeDefined();
      expect(end! > start!).toBe(true);
    }
  });

  it("produces deterministic output for the same input", () => {
    const captions = [caption({ text: "مرحبا بالعالم", startFrame: 0, endFrame: 60 })];
    expect(buildAssSubtitles(captions)).toBe(buildAssSubtitles(captions));
  });
});
