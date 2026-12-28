import { momentInsight, DISCOVERY_KEYS } from "@/presentation/components/moments/moment-utils";

describe("momentInsight", () => {
  it("recognizes the persisted YouTube Analytics retention discovery value", () => {
    expect(momentInsight({ analysisJson: {
      discovery: "youtube_analytics_retention",
      provider: "youtube-analytics",
      peakIntensity: 0.92,
      explanation: "A measured creator-retention peak.",
    } })).toEqual({
      discovery: "retention",
      explanation: "A measured creator-retention peak.",
      peak: 0.92,
      tightened: false,
    });
    expect(DISCOVERY_KEYS.retention).toBe("retention");
  });

  it("keeps semantic and fallback evidence distinct from measured retention", () => {
    expect(momentInsight({ analysisJson: { discovery: "semantic", explanation: "Complete explanation." } }).discovery).toBe("semantic");
    expect(momentInsight({ analysisJson: { discovery: "fallback" } }).discovery).toBe("fallback");
    expect(momentInsight({ analysisJson: { discovery: "unknown-provider" } }).discovery).toBe("unknown");
  });

  it("ignores malformed and non-finite evidence fields", () => {
    expect(momentInsight({ analysisJson: {
      discovery: "youtube_analytics_retention",
      explanation: " ",
      peakIntensity: Number.NaN,
      optimized: "not-an-object",
    } })).toEqual({
      discovery: "retention",
      explanation: null,
      peak: null,
      tightened: false,
    });
  });
});
