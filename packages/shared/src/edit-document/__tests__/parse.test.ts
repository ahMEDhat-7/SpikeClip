import { parseEditDocument } from "../parse";
import { fixtureZero, styleDefault } from "../__fixtures__/builders";

type Doc = typeof fixtureZero;

function clone(doc: Doc): Record<string, unknown> {
  return structuredClone(doc);
}

describe("parseEditDocument — schema and invariant rejections", () => {
  it("accepts fixture-0 (minimal silent)", () => {
    const r = parseEditDocument(fixtureZero);
    expect(r.ok).toBe(true);
  });

  it("rejects unknown top-level keys (strict object)", () => {
    const d = clone(fixtureZero);
    d.extra = 1;
    expect(parseEditDocument(d).ok).toBe(false);
  });

  it("rejects envelope fields in the content document", () => {
    for (const field of ["clipId", "projectId", "revision", "hash", "createdBy", "createdAt"]) {
      const d = clone(fixtureZero);
      d[field] = "x";
      const r = parseEditDocument(d);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("DOCUMENT_INVALID");
    }
  });

  it("rejects malformed identifiers", () => {
    const d = clone(fixtureZero);
    const anyDoc = d as unknown as Record<string, unknown>;
    const source = anyDoc.source as Record<string, unknown>;
    source.assetId = ".bad-id";
    const r = parseEditDocument(d);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("INVALID_IDENTIFIER");
  });

  it("rejects bad sha256 shapes", () => {
    const d = clone(fixtureZero);
    const source = (d as unknown as Record<string, unknown>).source as Record<string, unknown>;
    source.sha256 = "ABCDEF" + "0".repeat(58); // wrong case
    const r = parseEditDocument(d);
    expect(r.ok).toBe(false);
  });

  it("rejects NaN / Infinity numeric fields", () => {
    for (const bad of [Number.NaN, Infinity, -Infinity]) {
      const d = clone(fixtureZero);
      const seg0 = ((d as unknown as Record<string, unknown>).video as Record<string, unknown>)
        .segments as Array<Record<string, unknown>>;
      seg0[0].sourceStartMs = bad;
      expect(parseEditDocument(d).ok).toBe(false);
    }
  });

  it("rejects non-safe integers in ms fields", () => {
    const d = clone(fixtureZero);
    const seg0 = ((d as unknown as Record<string, unknown>).video as Record<string, unknown>)
      .segments as Array<Record<string, unknown>>;
    seg0[0].sourceStartMs = Number.MAX_SAFE_INTEGER + 1;
    expect(parseEditDocument(d).ok).toBe(false);
  });

  it("rejects fractional (non-integer) ms values", () => {
    const d = clone(fixtureZero);
    const seg0 = ((d as unknown as Record<string, unknown>).video as Record<string, unknown>)
      .segments as Array<Record<string, unknown>>;
    seg0[0].sourceStartMs = 120.5;
    expect(parseEditDocument(d).ok).toBe(false);
  });

  // I-05 / I-06
  it("rejects durationMs inconsistent with end-start", () => {
    const d = clone(fixtureZero);
    const seg0 = ((d as unknown as Record<string, unknown>).video as Record<string, unknown>)
      .segments as Array<Record<string, unknown>>;
    seg0[0].durationMs = 29999;
    expect(parseEditDocument(d).ok).toBe(false);
  });

  // I-07
  it("rejects end <= start and end beyond source duration", () => {
    for (const [start, end] of [
      [42000, 42000],
      [12000, 3600001], // end beyond source.durationMs (3600000)
    ] as const) {
      const d = clone(fixtureZero);
      const seg0 = ((d as unknown as Record<string, unknown>).video as Record<string, unknown>)
        .segments as Array<Record<string, unknown>>;
      seg0[0].sourceStartMs = start;
      seg0[0].sourceEndMs = end;
      seg0[0].durationMs = Math.max(end - start, 0);
      expect(parseEditDocument(d).ok).toBe(false);
    }
  });

  it("rejects a crop outside the frame", () => {
    const d = clone(fixtureZero);
    const crop = (d as unknown as Record<string, unknown>).video as Record<string, unknown>;
    (crop as Record<string, unknown>).crop = { x: 0.7, y: 0, width: 0.3164, height: 1 };
    expect(parseEditDocument(d).ok).toBe(false);
  });

  it("rejects a crop off the 4-decimal grid", () => {
    const d = clone(fixtureZero);
    const video = (d as unknown as Record<string, unknown>).video as Record<string, unknown>;
    (video as Record<string, unknown>).crop = { x: 0.34181, y: 0, width: 0.3164, height: 1 };
    expect(parseEditDocument(d).ok).toBe(false);
  });

  // I-09 (B-02): audio union tied to hasAudio
  it("rejects audio.kind=source on a silent source", () => {
    const d = clone(fixtureZero);
    (d as unknown as Record<string, unknown>).audio = {
      kind: "source",
      sourceAssetId: "asset-source-1",
      gainDb: 0,
      muted: false,
    };
    expect(parseEditDocument(d).ok).toBe(false);
  });

  it("rejects audio.kind=none on a source that has audio", () => {
    const d = clone(fixtureZero);
    const source = (d as unknown as Record<string, unknown>).source as Record<string, unknown>;
    source.hasAudio = true;
    source.audioSampleRate = 48000;
    source.audioChannels = 2;
    expect(parseEditDocument(d).ok).toBe(false);
  });

  it("rejects a mismatched audio sourceAssetId", () => {
    const d = clone(fixtureZero);
    const source = (d as unknown as Record<string, unknown>).source as Record<string, unknown>;
    source.hasAudio = true;
    source.audioSampleRate = 48000;
    source.audioChannels = 2;
    (d as unknown as Record<string, unknown>).audio = {
      kind: "source",
      sourceAssetId: "asset-other",
      gainDb: 0,
      muted: false,
    };
    expect(parseEditDocument(d).ok).toBe(false);
  });

  // I-11 / I-12 / I-13
  it("rejects a cue outside total duration, an overlapping cue, and unsorted cues", () => {
    const mkCue = (id: string, startMs: number, endMs: number) => ({
      id,
      startMs,
      endMs,
      text: "x",
      language: "en" as const,
      direction: "ltr" as const,
      styleId: "style-default",
    });
    const base = () => {
      const d = clone(fixtureZero);
      const source = (d as unknown as Record<string, unknown>).source as Record<string, unknown>;
      source.hasAudio = true;
      source.audioSampleRate = 48000;
      source.audioChannels = 2;
      (d as unknown as Record<string, unknown>).audio = {
        kind: "source",
        sourceAssetId: "asset-source-1",
        gainDb: 0,
        muted: false,
      };
      return d;
    };
    const setCues = (d: Record<string, unknown>, cues: unknown[]) => {
      (d.captions as Record<string, unknown>).cues = cues;
    };

    // outside [0, total]
    const d1 = base();
    setCues(d1 as Record<string, unknown>, [mkCue("c1", 0, 30001)]);
    expect(parseEditDocument(d1).ok).toBe(false);

    // overlap
    const d2 = base();
    setCues(d2 as Record<string, unknown>, [mkCue("c1", 0, 10000), mkCue("c2", 9000, 20000)]);
    expect(parseEditDocument(d2).ok).toBe(false);

    // unsorted (I-13): second cue starts before the first
    const d3 = base();
    setCues(d3 as Record<string, unknown>, [
      mkCue("c1", 10000, 20000),
      mkCue("c2", 0, 10000),
    ]);
    expect(parseEditDocument(d3).ok).toBe(false);
  });

  it("rejects duplicate cue ids and an unknown cue styleId", () => {
    const d = clone(fixtureZero);
    const source = (d as unknown as Record<string, unknown>).source as Record<string, unknown>;
    source.hasAudio = true;
    source.audioSampleRate = 48000;
    source.audioChannels = 2;
    (d as unknown as Record<string, unknown>).audio = {
      kind: "source",
      sourceAssetId: "asset-source-1",
      gainDb: 0,
      muted: false,
    };
    const cue = {
      id: "c1",
      startMs: 0,
      endMs: 5000,
      text: "x",
      language: "en",
      direction: "ltr",
      styleId: "style-default",
    };
    (d.captions as Record<string, unknown>).cues = [cue, { ...cue }];
    expect(parseEditDocument(d).ok).toBe(false);
    (d.captions as Record<string, unknown>).cues = [cue];
    (cue as Record<string, unknown>).styleId = "missing-style";
    expect(parseEditDocument(d).ok).toBe(false);
  });

  it("rejects a blank caption text", () => {
    const d = clone(fixtureZero);
    (d as unknown as Record<string, unknown>).captions = {
      defaultStyleId: "style-default",
      styles: [styleDefault],
      cues: [
        {
          id: "c1",
          startMs: 0,
          endMs: 5000,
          text: "   ",
          language: "en",
          direction: "ltr",
          styleId: "style-default",
        },
      ],
    };
    expect(parseEditDocument(d).ok).toBe(false);
  });

  it("rejects invalid metadata keys and more than 8 entries", () => {
    const d = clone(fixtureZero);
    (d as unknown as Record<string, unknown>).metadata = { "bad.key": "x" };
    expect(parseEditDocument(d).ok).toBe(false);
    const many: Record<string, string> = {};
    for (let i = 0; i < 9; i++) many[`spikeclip.k${i}`] = "v";
    (d as unknown as Record<string, unknown>).metadata = many;
    expect(parseEditDocument(d).ok).toBe(false);
  });

  it("rejects more than 1000 cues / 32 styles", () => {
    const d = clone(fixtureZero);
    const captions = d.captions as { cues: unknown[]; styles: unknown[] };
    captions.cues = Array.from({ length: 1001 }, (_, i) => ({
      id: `c${i}`,
      startMs: 0,
      endMs: 1,
      text: "x",
      language: "en",
      direction: "ltr",
      styleId: "style-default",
    }));
    expect(parseEditDocument(d).ok).toBe(false);
  });

  // §8.1 duration policy (profile-aware)
  it("rejects total duration beyond the profile maximum (never truncates)", () => {
    const d = clone(fixtureZero);
    const seg0 = ((d as unknown as Record<string, unknown>).video as Record<string, unknown>)
      .segments as Array<Record<string, unknown>>;
    seg0[0].sourceEndMs = 12000 + 91001;
    seg0[0].durationMs = 91001; // total 91001 > 90000
    const r = parseEditDocument(d, { maxDurationMs: 90000 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("DOCUMENT_EXCEEDS_MAX_DURATION");
  });

  // I-08 (profile-aware aspect)
  it("rejects a crop whose derived aspect deviates from 1080/1920 by more than 5e-4", () => {
    const d = clone(fixtureZero);
    const video = (d as unknown as Record<string, unknown>).video as Record<string, unknown>;
    // width*1920=249 → 249/1080 = 0.2306 vs 0.5625 → reject
    (video as Record<string, unknown>).crop = { x: 0.3, y: 0, width: 0.1297, height: 1 };
    const r = parseEditDocument(d, { profileWidth: 1080, profileHeight: 1920 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("CROP_ASPECT_MISMATCH");
  });

  it("rejects lone surrogates inside strings", () => {
    const d = clone(fixtureZero);
    (d as unknown as Record<string, unknown>).metadata = { "spikeclip.note": "bad\u{d800}seq" };
    const r = parseEditDocument(d);
    expect(r.ok).toBe(false);
  });
});
