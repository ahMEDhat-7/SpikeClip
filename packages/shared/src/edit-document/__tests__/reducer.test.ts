/**
 * M1-03 reducer tests (TEST-REDUCER-*).
 *
 * Covers: batch atomicity (failure at n applies none), no-op semantics,
 * duplicate IDs, overlap on timing update, style replacement, unknown
 * profile, commandIndex, immutability (input never mutated), cue
 * re-sorting, and profile-aware validation through the injected registry
 * view (H-07).
 */
import { applyCommands } from "../reducer";
import { validateCommands, MAX_COMMANDS_PER_BATCH } from "../commands";
import { parseEditDocument } from "../parse";
import { fixtureZero, styleDefault } from "../__fixtures__/builders";
import type { EditCommand } from "../commands";
import type { EditDocumentV1 } from "../schema";
import type { ProfileRegistryView } from "../reducer";

// The v1 profile view (M1-06 registry, injected read-only here).
const profiles: ProfileRegistryView = {
  get: (profileId: string) =>
    profileId === "vertical-1080x1920"
      ? { id: "vertical-1080x1920", version: 1, width: 1080, height: 1920, maxDurationMs: 90000 }
      : null,
};

const deps = { profiles };

function baseDoc(): EditDocumentV1 {
  const r = parseEditDocument(fixtureZero);
  if (!r.ok) throw new Error("fixture parse failed");
  return structuredClone(r.value);
}

/** Source-audio doc (fixture-0 is silent): enables gain + cue tests. */
function audioDoc(): EditDocumentV1 {
  const d = baseDoc();
  const source = d.source;
  source.hasAudio = true;
  source.audioSampleRate = 48000;
  source.audioChannels = 2;
  d.audio = { kind: "source", sourceAssetId: "asset-source-1", gainDb: 0, muted: false };
  d.captions.styles = [styleDefault];
  return d;
}

const cue1 = {
  id: "cue-1",
  startMs: 0,
  endMs: 10000,
  text: "first",
  language: "en" as const,
  direction: "ltr" as const,
  styleId: "style-default",
};

describe("applyCommands — batch semantics (I-20)", () => {
  it("applies a valid batch and returns the new document", () => {
    const d = audioDoc();
    const commands: EditCommand[] = [
      { type: "AddCaptionCue", cue: { ...cue1 } },
      { type: "SetAudioGain", gainDb: -3.2, muted: false },
    ];
    const r = applyCommands(d, commands, deps);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.captions.cues).toHaveLength(1);
    expect(r.value.captions.cues[0]?.id).toBe("cue-1");
    expect((r.value.audio as { gainDb: number }).gainDb).toBe(-3.2);
  });

  it("failure at command n applies NONE of the batch (all-or-nothing)", () => {
    const d = audioDoc();
    const before = JSON.stringify(d.captions.cues);
    const commands: EditCommand[] = [
      { type: "AddCaptionCue", cue: { ...cue1 } }, // would succeed
      { type: "DeleteCaptionCue", cueId: "nope" }, // fails (unknown)
    ];
    const r = applyCommands(d, commands, deps);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.commandIndex).toBe(1);
    // Input untouched; caller discards the partial state entirely.
    expect(JSON.stringify(d.captions.cues)).toBe(before);
  });

  it("never mutates the input document (immutability)", () => {
    const d = audioDoc();
    const snapshot = JSON.stringify(d);
    const r = applyCommands(d, [{ type: "AddCaptionCue", cue: { ...cue1 } }], deps);
    expect(r.ok).toBe(true);
    expect(JSON.stringify(d)).toBe(snapshot);
  });

  it("unknown profile in SetOutputProfile fails with commandIndex", () => {
    const d = audioDoc();
    const r = applyCommands(d, [{ type: "SetOutputProfile", profileId: "not-in-registry" }], deps);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.commandIndex).toBe(0);
  });

  it("SetOutputProfile to the same profile is accepted (no-op content-wise)", () => {
    const d = audioDoc();
    const r = applyCommands(d, [{ type: "SetOutputProfile", profileId: "vertical-1080x1920" }], deps);
    expect(r.ok).toBe(true);
  });

  it("rejects empty command batches? (no: valid — zero commands = no-op)", () => {
    const d = audioDoc();
    const r = applyCommands(d, [], deps);
    expect(r.ok).toBe(true);
  });
});

describe("applyCommands — cues (I-12/I-13/I-14/I-15)", () => {
  it("AddCaptionCue re-sorts by (startMs,endMs,id) when inserted out of order", () => {
    const d = audioDoc();
    d.captions.cues = [
      { id: "c-b", startMs: 10000, endMs: 20000, text: "b", language: "en", direction: "ltr", styleId: "style-default" },
    ];
    const r = applyCommands(d, [{ type: "AddCaptionCue", cue: { ...cue1 } }], deps);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.captions.cues.map((c) => c.id)).toEqual(["cue-1", "c-b"]);
  });

  it("AddCaptionCue with duplicate id fails", () => {
    const d = audioDoc();
    d.captions.cues = [{ ...cue1 }];
    const r = applyCommands(d, [{ type: "AddCaptionCue", cue: { ...cue1 } }], deps);
    expect(r.ok).toBe(false);
  });

  it("AddCaptionCue with unknown styleId fails", () => {
    const d = audioDoc();
    const r = applyCommands(d, [
      { type: "AddCaptionCue", cue: { ...cue1, styleId: "missing" } },
    ], deps);
    expect(r.ok).toBe(false);
  });

  it("AddCaptionCue overlapping an existing cue fails (I-12)", () => {
    const d = audioDoc();
    d.captions.cues = [{ ...cue1 }]; // [0,10000)
    const r = applyCommands(d, [
      { type: "AddCaptionCue", cue: { ...cue1, id: "cue-2", startMs: 9000, endMs: 15000 } },
    ], deps);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("CAPTION_CUES_OVERLAP");
  });

  it("UpdateCaptionTiming into an overlap fails; into a gap succeeds and re-sorts", () => {
    const d = audioDoc();
    d.captions.cues = [
      { id: "c-a", startMs: 0, endMs: 5000, text: "a", language: "en", direction: "ltr", styleId: "style-default" },
      { id: "c-b", startMs: 5000, endMs: 10000, text: "b", language: "en", direction: "ltr", styleId: "style-default" },
    ];
    const bad = applyCommands(d, [{ type: "UpdateCaptionTiming", cueId: "c-b", startMs: 4000, endMs: 9000 }], deps);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe("CAPTION_CUES_OVERLAP");

    const good = applyCommands(d, [{ type: "UpdateCaptionTiming", cueId: "c-b", startMs: 15000, endMs: 20000 }], deps);
    expect(good.ok).toBe(true);
    if (good.ok) expect(good.value.captions.cues.map((c) => c.id)).toEqual(["c-a", "c-b"]);

    const cross = applyCommands(d, [{ type: "UpdateCaptionTiming", cueId: "c-b", startMs: 7000, endMs: 12000 }], deps);
    expect(cross.ok).toBe(true); // b moves after a — must be re-sorted
    if (cross.ok) {
      const ids = cross.value.captions.cues.map((c) => c.id);
      expect(ids[0]).toBe("c-a");
    }
  });

  it("UpdateCaptionText NFC-normalizes, rejects blank and lone surrogates", () => {
    const d = audioDoc();
    d.captions.cues = [{ ...cue1 }];
    const nfd = applyCommands(d, [{ type: "UpdateCaptionText", cueId: "cue-1", text: "Cafe\u0301" }], deps);
    expect(nfd.ok).toBe(true);
    if (nfd.ok) expect(nfd.value.captions.cues[0]?.text).toBe("Caf\u00e9");

    const blank = applyCommands(d, [{ type: "UpdateCaptionText", cueId: "cue-1", text: "   " }], deps);
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.error.code).toBe("EMPTY_CAPTION_TEXT");

    const lone = applyCommands(d, [{ type: "UpdateCaptionText", cueId: "cue-1", text: "bad\u{d800}" }], deps);
    expect(lone.ok).toBe(false);
  });

  it("DeleteCaptionCue removes a cue; unknown cueId fails", () => {
    const d = audioDoc();
    d.captions.cues = [{ ...cue1 }];
    const r = applyCommands(d, [{ type: "DeleteCaptionCue", cueId: "cue-1" }], deps);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.captions.cues).toHaveLength(0);
    const missing = applyCommands(r.value, [{ type: "DeleteCaptionCue", cueId: "ghost" }], deps);
    expect(missing.ok).toBe(false);
  });

  it("SetCaptionCueStyle and SetCueDirection validate their targets", () => {
    const d = audioDoc();
    d.captions.styles = [
      { id: "a", fontFamilyKey: "inter", fontSizePx: 40, bold: false, italic: false, primaryColor: "#FFFFFF", outlineColor: "#000000", outlineWidthPx: 2, alignment: "bottom-center", maxLineChars: 24 },
      { id: "b", fontFamilyKey: "noto-sans-arabic", fontSizePx: 40, bold: false, italic: false, primaryColor: "#FFFFFF", outlineColor: "#000000", outlineWidthPx: 2, alignment: "bottom-center", maxLineChars: 24 },
    ];
    d.captions.defaultStyleId = "a";
    d.captions.cues = [{ id: "c", startMs: 0, endMs: 1000, text: "x", language: "en", direction: "ltr", styleId: "a" }];

    const ok1 = applyCommands(d, [{ type: "SetCaptionCueStyle", cueId: "c", styleId: "b" }], deps);
    expect(ok1.ok).toBe(true);
    if (ok1.ok) expect(ok1.value.captions.cues[0]?.styleId).toBe("b");
    const bad1 = applyCommands(d, [{ type: "SetCaptionCueStyle", cueId: "c", styleId: "zz" }], deps);
    expect(bad1.ok).toBe(false);

    const ok2 = applyCommands(d, [{ type: "SetCueDirection", cueId: "c", direction: "rtl" }], deps);
    expect(ok2.ok).toBe(true);
    if (ok2.ok) expect(ok2.value.captions.cues[0]?.direction).toBe("rtl");
  });
});

describe("applyCommands — styles, crop, range, audio (I-05…I-09)", () => {
  it("SetCaptionStyle replaces same-id and appends new (sorted by id)", () => {
    const d = audioDoc();
    const s = { ...styleDefault, fontSizePx: 72 };
    const r = applyCommands(d, [{ type: "SetCaptionStyle", style: s }], deps);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.captions.styles).toHaveLength(1);
    expect(r.value.captions.styles[0]?.fontSizePx).toBe(72);
    const added = applyCommands(d, [
      {
        type: "SetCaptionStyle",
        style: { ...styleDefault, id: "zz-new", fontSizePx: 12 },
      },
    ], deps);
    expect(added.ok).toBe(true);
    if (added.ok) {
      expect(added.value.captions.styles.map((s) => s.id)).toEqual(["style-default", "zz-new"]);
    }
  });

  it("SetClipRange rewrites segment (I-05 derived duration) and rejects out-of-source", () => {
    const d = audioDoc();
    const r = applyCommands(d, [{ type: "SetClipRange", segmentId: "seg-1", sourceStartMs: 10000, sourceEndMs: 20000 }], deps);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const seg = r.value.video.segments[0];
    expect(seg?.sourceStartMs).toBe(10000);
    expect(seg?.durationMs).toBe(10000);
    expect(seg?.timelineStartMs).toBe(0);

    const bad = applyCommands(d, [{ type: "SetClipRange", segmentId: "seg-1", sourceStartMs: 5, sourceEndMs: 5 }], deps);
    expect(bad.ok).toBe(false);
    const wrongId = applyCommands(d, [{ type: "SetClipRange", segmentId: "other", sourceStartMs: 0, sourceEndMs: 1000 }], deps);
    expect(wrongId.ok).toBe(false);
  });

  it("SetCropRect validates grid and profile aspect through the registry view", () => {
    const d = audioDoc();
    const ok1 = applyCommands(d, [{ type: "SetCropRect", crop: { x: 0.3418, y: 0, width: 0.3164, height: 1 } }], deps);
    expect(ok1.ok).toBe(true);
    const offGrid = applyCommands(d, [{ type: "SetCropRect", crop: { x: 0.34181, y: 0, width: 0.3164, height: 1 } }], deps);
    expect(offGrid.ok).toBe(false);
    if (!offGrid.ok) expect(offGrid.error.code).toBe("INVALID_COMMAND");
    const badAspect = applyCommands(d, [{ type: "SetCropRect", crop: { x: 0.1, y: 0, width: 0.1, height: 1 } }], deps);
    expect(badAspect.ok).toBe(false);
    if (!badAspect.ok) expect(badAspect.error.code).toBe("CROP_ASPECT_MISMATCH");
  });

  it("SetAudioGain validates range and requires a source track", () => {
    const d = audioDoc();
    const r = applyCommands(d, [{ type: "SetAudioGain", gainDb: -12, muted: true }], deps);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect((r.value.audio as { muted: boolean }).muted).toBe(true);
    }
    const tooLoud = applyCommands(d, [{ type: "SetAudioGain", gainDb: 13, muted: false }], deps);
    expect(tooLoud.ok).toBe(false);
    const silent = baseDoc(); // audio.kind = none
    const onSilent = applyCommands(silent, [{ type: "SetAudioGain", gainDb: 0, muted: false }], deps);
    expect(onSilent.ok).toBe(false);
  });

  it("final validation catches cross-command violations (max duration after SetClipRange)", () => {
    const d = audioDoc();
    const r = applyCommands(
      d,
      [{ type: "SetClipRange", segmentId: "seg-1", sourceStartMs: 0, sourceEndMs: 150000 }],
      deps,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("DOCUMENT_EXCEEDS_MAX_DURATION");
  });
});

describe("validateCommands — boundary checks", () => {
  it("rejects unknown command types and oversized batches", () => {
    expect(validateCommands([{ type: "SetCaptionCueLanguage", cueId: "x", language: "ar" } as never]))
      .not.toBeNull();
    const huge = Array.from({ length: MAX_COMMANDS_PER_BATCH + 1 }, () => ({
      type: "SetAudioGain",
      gainDb: 0,
      muted: false,
    }));
    const e = validateCommands(huge);
    expect(e).not.toBeNull();
    if (e !== null) expect(e.code).toBe("INVALID_COMMAND_BATCH");
  });

  it("accepts a well-formed mixed batch", () => {
    expect(
      validateCommands([
        { type: "AddCaptionCue", cue: { ...cue1 } },
        { type: "SetAudioGain", gainDb: 0, muted: true },
        { type: "SetOutputProfile", profileId: "vertical-1080x1920" },
      ]),
    ).toBeNull();
  });
});
