import {
  COST_TABLE_VERSION,
  DEFAULT_COST_TABLE,
  estimateCost,
  loadCostTable,
} from "../cost-estimate";

describe("cost estimate (FR-019)", () => {
  it("reports a version alongside every estimate", () => {
    const estimate = estimateCost({});
    expect(estimate.version).toBe(COST_TABLE_VERSION);
    expect(estimate.totalMicros).toBe(0);
  });

  it("uses default rates for unknown provider/model and renderer pairs", () => {
    const estimate = estimateCost({
      transcriptions: [{ provider: "openai-compatible", model: "whisper-1", count: 2, minutes: 10 }],
      renders: [{ rendererVersion: "ffmpeg-7.1-r3", count: 3, minutes: 5 }],
    });
    expect(estimate.transcriptionMicros).toBe(
      DEFAULT_COST_TABLE.defaultTranscriptionMicrosPerMinute * 10,
    );
    expect(estimate.renderMicros).toBe(DEFAULT_COST_TABLE.defaultRenderMicrosPerMinute * 5);
    expect(estimate.totalMicros).toBe(
      estimate.transcriptionMicros + estimate.renderMicros,
    );
  });

  it("prefers exact provider/model and renderer-version rates", () => {
    const table = {
      defaultTranscriptionMicrosPerMinute: 1000,
      defaultRenderMicrosPerMinute: 2000,
      transcription: { "openai-compatible/whisper-1": 60_000 },
      render: { "ffmpeg-7.1-r3": 50_000 },
    };
    const estimate = estimateCost(
      {
        transcriptions: [{ provider: "openai-compatible", model: "whisper-1", count: 1, minutes: 1 }],
        renders: [{ rendererVersion: "ffmpeg-7.1-r3", count: 1, minutes: 2 }],
      },
      table,
    );
    expect(estimate.transcriptionMicros).toBe(60_000);
    expect(estimate.renderMicros).toBe(100_000);
  });

  it("rounds fractional minutes to whole micros, never floats", () => {
    const estimate = estimateCost({
      transcriptions: [{ provider: "p", model: "m", count: 1, minutes: 0.3333 }],
    });
    expect(Number.isInteger(estimate.totalMicros)).toBe(true);
    expect(estimate.totalMicros).toBe(Math.round(DEFAULT_COST_TABLE.defaultTranscriptionMicrosPerMinute * 0.3333));
  });

  describe("env override", () => {
    it("loads a valid JSON table", () => {
      const table = loadCostTable({
        USAGE_COST_TABLE_JSON: JSON.stringify({
          defaultTranscriptionMicrosPerMinute: 1234,
          defaultRenderMicrosPerMinute: 5678,
          transcription: { "a/b": 99 },
        }),
      });
      expect(table.defaultTranscriptionMicrosPerMinute).toBe(1234);
      expect(table.defaultRenderMicrosPerMinute).toBe(5678);
      expect(table.transcription?.["a/b"]).toBe(99);
    });

    it("falls back to defaults for malformed or hostile input", () => {
      expect(loadCostTable({ USAGE_COST_TABLE_JSON: "not json" })).toEqual(DEFAULT_COST_TABLE);
      expect(loadCostTable({ USAGE_COST_TABLE_JSON: "[1,2,3]" })).toEqual(DEFAULT_COST_TABLE);
      expect(
        loadCostTable(
          { USAGE_COST_TABLE_JSON: JSON.stringify({ defaultTranscriptionMicrosPerMinute: -5 }) },
        ).defaultTranscriptionMicrosPerMinute,
      ).toBe(DEFAULT_COST_TABLE.defaultTranscriptionMicrosPerMinute);
      expect(
        loadCostTable(
          { USAGE_COST_TABLE_JSON: JSON.stringify({ transcription: { a: "NaN" } }) },
        ).transcription,
      ).toEqual({});
      expect(loadCostTable({})).toEqual(DEFAULT_COST_TABLE);
    });
  });
});
