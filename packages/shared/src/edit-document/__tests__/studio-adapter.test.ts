/**
 * M1-04 adapter tests (TEST-ADAPTER-*).
 *
 * Coverage: round-trip for supported actions (trim / add_captions /
 * mix_audio; platform → SetOutputProfile), explicit rejection matrix for
 * every unsupported legacy action, the explicit-direction requirement
 * (D7: no silent ltr/r guess), unit conversion (legacy s → ms),
 * determinism (same input ⇒ same batch), and semantic-drift guards
 * (legacy visual attributes never leak into commands).
 */
import { adaptStudioActions, type AdapterContext } from "../studio-adapter";
import type { EditCommand } from "../commands";

const ctx = (over: Partial<AdapterContext> = {}): AdapterContext => ({
  segmentId: "seg-1",
  direction: "ltr",
  ...over,
});

describe("TEST-ADAPTER-01 supported: trim → SetClipRange", () => {
  it("converts legacy seconds to integer ms", () => {
    const r = adaptStudioActions(
      [{ action: "trim", startTime: 2, endTime: 12.5 }],
      ctx(),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toEqual<Readonly<EditCommand>[]>([
      { type: "SetClipRange", segmentId: "seg-1", sourceStartMs: 2000, sourceEndMs: 12500 },
    ]);
  });

  it("is deterministic across repeated calls", () => {
    const input = [{ action: "trim", startTime: 2, endTime: 12.5 }];
    const a = adaptStudioActions(input, ctx());
    const b = adaptStudioActions(input, ctx());
    expect(a).toEqual(b);
  });
});

describe("TEST-ADAPTER-02 supported: add_captions → AddCaptionCue", () => {
  it("emits a fully-specified cue from explicit context (direction given)", () => {
    const r = adaptStudioActions(
      [{ action: "add_captions", text: "مرحبا", start: 1, end: 3 }],
      ctx({ direction: "rtl", language: "ar", styleId: "style-ar" }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toEqual<Readonly<EditCommand>[]>([
      {
        type: "AddCaptionCue",
        cue: {
          id: "cue-legacy-1",
          startMs: 1000,
          endMs: 3000,
          text: "مرحبا",
          language: "ar",
          direction: "rtl",
          styleId: "style-ar",
        },
      },
    ]);
  });

  it("TEST-ADAPTER-02b: refuses caption adaptation without an explicit direction (D7)", () => {
    const r = adaptStudioActions(
      [{ action: "add_captions", text: "hello", start: 0, end: 1 }],
      { segmentId: "seg-1" } as unknown as AdapterContext,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("MISSING_DIRECTION");
    expect(r.error.code).not.toBe("rtl"); // no silent default, obviously
  });

  it("visual-only legacy attributes never leak into the command (no semantic drift)", () => {
    const r = adaptStudioActions(
      [
        {
          action: "add_captions",
          text: "hi",
          start: 0,
          end: 1,
          font: "impact",
          size: 96,
          color: "#FF0000",
          position: "top",
          animation: "pop",
          style: "neon",
          opacity: 0.5,
          strokeWidth: 6,
          x: 10,
          y: 90,
        },
      ],
      ctx({ direction: "ltr", language: "en", styleId: "style-default" }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // Exact shape: only the M1 cue fields — none of font/size/color/...
    expect(r.value[0]).toEqual({
      type: "AddCaptionCue",
      cue: {
        id: "cue-legacy-1",
        startMs: 0,
        endMs: 1000,
        text: "hi",
        language: "en",
        direction: "ltr",
        styleId: "style-default",
      },
    });
  });
});

describe("TEST-ADAPTER-03 supported: mix_audio → SetAudioGain", () => {
  it("maps volume 0..1 to dB gain clamped to [-60, 12]", () => {
    const r = adaptStudioActions(
      [{ action: "mix_audio", volume: 0.5 }],
      ctx(),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const cmd = r.value[0];
    expect(cmd?.type).toBe("SetAudioGain");
    if (cmd?.type !== "SetAudioGain") return;
    expect(cmd.gainDb).toBeCloseTo(-6.02, 1); // 20*log10(0.5)
    expect(cmd.muted).toBe(false);
  });

  it("volume 0 => muted at the floor", () => {
    const r = adaptStudioActions([{ action: "mix_audio", volume: 0 }], ctx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const cmd = r.value[0];
    expect(cmd?.type).toBe("SetAudioGain");
    if (cmd?.type !== "SetAudioGain") return;
    expect(cmd.muted).toBe(true);
    expect(cmd.gainDb).toBeLessThanOrEqual(-60 + 1e-9);
  });
});

describe("TEST-ADAPTER-04 platform → SetOutputProfile (representable subset)", () => {
  it("emits SetOutputProfile first when the platform preset is 1080x1920", () => {
    const r = adaptStudioActions(
      [{ action: "trim", startTime: 0, endTime: 5 }],
      ctx({ platform: "youtube-shorts" }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value[0]).toEqual({ type: "SetOutputProfile", profileId: "vertical-1080x1920" });
    expect(r.value).toHaveLength(2);
  });
});

describe("TEST-ADAPTER-05 rejection matrix (unsupported legacy actions)", () => {
  const unsupported: ReadonlyArray<{ action: string; body: Record<string, unknown> }> = [
    { action: "apply_effect", body: { type: "vignette", intensity: 0.5 } },
    { action: "set_speed", body: { rate: 2 } },
    { action: "add_overlay", body: { assetKey: "overlay-x" } },
    { action: "set_transition", body: { type: "fade", duration: 0.5, position: "end" } },
    { action: "add_background", body: { color: "#000000", startTime: 0, endTime: 2 } },
    { action: "hook_overlay", body: { text: "hook" } },
  ];
  for (const u of unsupported) {
    it(`rejects ${u.action} with UNSUPPORTED_LEGACY_ACTION`, () => {
      const r = adaptStudioActions([{ action: u.action, ...u.body }], ctx());
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe("UNSUPPORTED_LEGACY_ACTION");
      expect(r.error.index).toBe(0);
      expect(r.error.action).toBe(u.action);
    });
  }

  it("rejects malformed actions with INVALID_INPUT at the right index", () => {
    const r = adaptStudioActions(
      [
        { action: "trim", startTime: 0, endTime: 2 },
        { action: "not_a_real_action" },
      ],
      ctx(),
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("INVALID_INPUT");
    expect(r.error.index).toBe(1);
  });
});

describe("TEST-ADAPTER-06 mixed supported batch", () => {
  it("trim + captions + audio in one batch, deterministic order", () => {
    const r = adaptStudioActions(
      [
        { action: "trim", startTime: 10, endTime: 40 },
        { action: "add_captions", text: "نبدأ", start: 0, end: 5 },
        { action: "mix_audio", volume: 0.25 },
      ],
      ctx({ direction: "rtl", language: "ar" }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const types = r.value.map((c) => c.type);
    expect(types).toEqual(["SetClipRange", "AddCaptionCue", "SetAudioGain"]);
  });
});

describe("TEST-ADAPTER-07 no leakage of security-relevant fields", () => {
  it("add_overlay assetKey never appears in any emitted command", () => {
    // add_overlay is unsupported, so nothing is emitted at all.
    const r = adaptStudioActions(
      [{ action: "add_overlay", assetKey: "/etc/passwd" }],
      ctx(),
    );
    expect(r.ok).toBe(false);
  });

  it("empty and non-array inputs are rejected cleanly", () => {
    expect(adaptStudioActions([], ctx()).ok).toBe(false);
    expect(adaptStudioActions("nope" as never, ctx()).ok).toBe(false);
  });
});
