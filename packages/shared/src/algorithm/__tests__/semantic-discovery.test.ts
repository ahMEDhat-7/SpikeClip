import {
  OBJECTIVE_PROFILES,
  OBJECTIVE_PROFILE_VERSION,
  POSITIVE_FACTORS,
  SIGNAL_FACTORS,
  consolidateCandidates,
  containsWord,
  discoverSemanticMoments,
  overlapRatio,
  rankMoments,
  startsWithWord,
  type CandidateMoment,
  type SignalFactor,
} from "../semantic-discovery";
import type { TranscriptSegment } from "../../content/transcript";

function seg(text: string, start: number, end: number, language = "en"): TranscriptSegment {
  return { text, start, end, language };
}

function reading(candidate: CandidateMoment, factor: SignalFactor): number {
  const found = candidate.signals.find((s) => s.factor === factor);
  if (!found) throw new Error(`missing signal ${factor}`);
  return found.score;
}

describe("Arabic/Latin word-boundary matching", () => {
  it("matches whole words only, case-insensitively for Latin", () => {
    expect(startsWithWord("Why did this happen?", "why")).toBe(true);
    expect(startsWithWord("Why did this happen?", "Why")).toBe(true);
    expect(startsWithWord("Why did this happen?", "wh")).toBe(false);
    expect(containsWord("this is the truth", "truth")).toBe(true);
    expect(containsWord("this is truthful", "truth")).toBe(false);
    expect(containsWord("untruthful statement", "truth")).toBe(false);
  });

  it("treats Arabic letters as word characters", () => {
    // "و" is the conjunction prefix in "وكان" — must not match on its own.
    expect(startsWithWord("وكان الحدث كبيراً", "و")).toBe(false);
    expect(containsWord("وكان الحدث كبيراً", "و")).toBe(false);
    expect(startsWithWord("و كان الحدث كبيراً", "و")).toBe(true);
    expect(containsWord("هذا هو السر الحقيقي", "السر")).toBe(true);
    expect(containsWord("هذا السر الحقيقي", "السر")).toBe(true);
  });
});

describe("discoverSemanticMoments", () => {
  it("returns nothing for an empty transcript", () => {
    expect(discoverSemanticMoments([])).toEqual([]);
  });

  it("scores an English question opener as a strong hook with timestamped evidence", () => {
    const [candidate] = discoverSemanticMoments([
      seg("Why did this happen?", 0, 8),
      seg("Because the market shifted overnight.", 8, 20),
    ]);

    expect(candidate).toBeDefined();
    expect(candidate.strategy).toBe("semantic");
    expect(reading(candidate, "hook")).toBeGreaterThanOrEqual(0.5);
    expect(reading(candidate, "standalone")).toBeGreaterThan(0.5);
    expect(reading(candidate, "contextDependency")).toBe(0);

    const hook = candidate.signals.find((s) => s.factor === "hook");
    expect(hook?.reasons.join(" ")).toMatch(/\d\d:\d\d/);
    expect(candidate.evidence.every((e) => e.strategy === "semantic")).toBe(true);
    expect(candidate.evidence.every((e) => e.sourceStartSec >= 0 && e.sourceEndSec <= 20)).toBe(true);
  });

  it("detects Arabic question openers and RTL markers", () => {
    const [candidate] = discoverSemanticMoments([
      seg("هل تعلم السر الحقيقي؟", 0, 8),
      seg("لأن التوقيت هو كل شيء.", 8, 22),
    ]);

    expect(candidate).toBeDefined();
    expect(reading(candidate, "hook")).toBeGreaterThanOrEqual(0.5);
    // "لأن" opens the payoff unit → narrative connective link.
    expect(reading(candidate, "narrative")).toBeGreaterThan(0);
  });

  it("penalises windows that open on a connective or pronoun", () => {
    const [dangling] = discoverSemanticMoments([
      seg("But it was already too late to change anything.", 0, 18),
    ]);
    const [clean] = discoverSemanticMoments([
      seg("The deadline arrived before anyone expected it.", 0, 18),
    ]);

    expect(reading(dangling, "contextDependency")).toBeGreaterThan(0);
    expect(reading(clean, "contextDependency")).toBe(0);
    expect(clean.baseScore).toBeGreaterThan(dangling.baseScore);
  });

  it("emits every signal factor and evidence for each reason", () => {
    const [candidate] = discoverSemanticMoments([
      seg("Can you believe this? It changed everything!", 0, 20),
    ]);

    expect(candidate.signals.map((s) => s.factor).sort()).toEqual([...SIGNAL_FACTORS].sort());
    expect(candidate.evidence.length).toBe(
      candidate.signals.reduce((sum, s) => sum + s.reasons.length, 0),
    );
    expect(candidate.evidence.every((e) => e.sourceEndSec >= e.sourceStartSec)).toBe(true);
  });

  it("scores the FR-009 dimensions (S-D D2): information, emotion, audio/visual", () => {
    // Information: causal marker + two figure-bearing units.
    const [informative] = discoverSemanticMoments([
      seg("The reason is simple: 42 percent improve by step 2 of 5.", 0, 20),
    ]);
    expect(reading(informative, "informationValue")).toBeGreaterThan(0);

    // Emotion: emotional vocabulary + a first-person account.
    const [emotional] = discoverSemanticMoments([
      seg("I was so proud of this amazing result!", 0, 20),
    ]);
    expect(reading(emotional, "emotionalEngagement")).toBeGreaterThan(0);

    // Audio/visual: opens on a directive to watch/listen.
    const [av] = discoverSemanticMoments([
      seg("Watch what happens when the colors change on screen.", 0, 20),
    ]);
    expect(reading(av, "visualAudioEngagement")).toBeGreaterThan(0);

    // A plain statement carries none of the three (no false positives).
    const [plain] = discoverSemanticMoments([
      seg("The meeting continued after the agenda was reviewed.", 0, 20),
    ]);
    expect(reading(plain, "informationValue")).toBe(0);
    expect(reading(plain, "emotionalEngagement")).toBe(0);
    expect(reading(plain, "visualAudioEngagement")).toBe(0);
  });

  it("honours duration bounds and the candidate cap", () => {
    const segments = Array.from({ length: 40 }, (_, i) =>
      seg(`Statement number ${i} with words.`, i * 5, i * 5 + 5),
    );

    const bounded = discoverSemanticMoments(segments, { minDurationSec: 20, maxDurationSec: 30 });
    for (const candidate of bounded) {
      expect(candidate.endSec - candidate.startSec).toBeGreaterThanOrEqual(20);
      expect(candidate.endSec - candidate.startSec).toBeLessThanOrEqual(30);
    }

    const capped = discoverSemanticMoments(segments, { maxCandidates: 3 });
    expect(capped.length).toBeLessThanOrEqual(3);
    // Ranked by baseScore descending.
    for (let i = 1; i < capped.length; i++) {
      expect(capped[i - 1].baseScore).toBeGreaterThanOrEqual(capped[i].baseScore);
    }
  });

  it("is deterministic for the same transcript", () => {
    const segments = [seg("Why does this matter? Because timing decides everything.", 0, 25)];
    expect(discoverSemanticMoments(segments)).toEqual(discoverSemanticMoments(segments));
  });
});

describe("rankMoments", () => {
  function candidate(overrides: Partial<CandidateMoment> & { id: string }): CandidateMoment {
    const provided = overrides.signals ?? [];
    const signals = SIGNAL_FACTORS.map((factor) => ({
      factor,
      score: provided.find((s) => s.factor === factor)?.score ?? 0.5,
      reasons: provided.find((s) => s.factor === factor)?.reasons ?? ["reason"],
    }));
    return {
      id: overrides.id,
      startSec: overrides.startSec ?? 0,
      endSec: overrides.endSec ?? 30,
      strategy: overrides.strategy ?? "semantic",
      signals,
      evidence: overrides.evidence ?? [],
      baseScore: overrides.baseScore ?? 0,
    };
  }

  it("ranks descending, assigns 1-based ranks and stamps provenance", () => {
    const strong = candidate({
      id: "strong",
      signals: [
        { factor: "hook", score: 1, reasons: ["opens with a question at 00:00"] },
        { factor: "narrative", score: 1, reasons: ["question is answered at 00:05"] },
        { factor: "standalone", score: 1, reasons: ["ends on a sentence boundary at 00:30"] },
        { factor: "engagement", score: 1, reasons: ["exclamatory delivery at 00:01"] },
        { factor: "contextDependency", score: 0, reasons: [] },
      ],
    });
    const weak = candidate({
      id: "weak",
      signals: [
        { factor: "hook", score: 0, reasons: [] },
        { factor: "narrative", score: 0, reasons: [] },
        { factor: "standalone", score: 0, reasons: [] },
        { factor: "engagement", score: 0, reasons: [] },
        { factor: "contextDependency", score: 1, reasons: ["opens with a connective at 00:00"] },
      ],
    });

    const ranked = rankMoments([weak, strong], { objective: "general" });
    expect(ranked.map((r) => r.id)).toEqual(["strong", "weak"]);
    expect(ranked[0].rank).toBe(1);
    expect(ranked[1].rank).toBe(2);
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score);
    expect(ranked[0].objective).toBe("general");
    expect(ranked[0].weightsVersion).toBe(OBJECTIVE_PROFILE_VERSION);
    expect(ranked[0].explanation).toContain("semantic candidate");
    expect(ranked[0].explanation).toContain("00:00–00:30");
  });

  it("treats contextDependency as a penalty, not a reward", () => {
    const bound = candidate({
      id: "bound",
      signals: [
        { factor: "hook", score: 0.5, reasons: ["question at 00:00"] },
        { factor: "narrative", score: 0.5, reasons: ["answered at 00:05"] },
        { factor: "standalone", score: 0.5, reasons: ["sentence boundary at 00:30"] },
        { factor: "engagement", score: 0.5, reasons: ["emotional markers"] },
        { factor: "contextDependency", score: 1, reasons: ["opens with a connective at 00:00"] },
      ],
    });
    const free = candidate({
      id: "free",
      signals: [
        { factor: "hook", score: 0.5, reasons: ["question at 00:00"] },
        { factor: "narrative", score: 0.5, reasons: ["answered at 00:05"] },
        { factor: "standalone", score: 0.5, reasons: ["sentence boundary at 00:30"] },
        { factor: "engagement", score: 0.5, reasons: ["emotional markers"] },
        { factor: "contextDependency", score: 0, reasons: [] },
      ],
    });

    const ranked = rankMoments([bound, free]);
    expect(ranked[0].id).toBe("free");
    expect(ranked[0].explanation).not.toContain("connective");
  });

  it("reorders under a different objective profile", () => {
    const hookHeavy = candidate({
      id: "hook",
      signals: [
        { factor: "hook", score: 1, reasons: ["opens with a question at 00:00"] },
        { factor: "narrative", score: 0, reasons: [] },
        { factor: "standalone", score: 0, reasons: [] },
        { factor: "engagement", score: 0, reasons: [] },
        { factor: "contextDependency", score: 0, reasons: [] },
      ],
    });
    const storyHeavy = candidate({
      id: "story",
      signals: [
        { factor: "hook", score: 0, reasons: [] },
        { factor: "narrative", score: 1, reasons: ["question is answered at 00:05"] },
        { factor: "standalone", score: 0, reasons: [] },
        { factor: "engagement", score: 0, reasons: [] },
        { factor: "contextDependency", score: 0, reasons: [] },
      ],
    });

    expect(rankMoments([hookHeavy, storyHeavy], { objective: "entertainment" })[0].id).toBe("hook");
    expect(rankMoments([hookHeavy, storyHeavy], { objective: "storytelling" })[0].id).toBe("story");
    expect(rankMoments([hookHeavy, storyHeavy], { objective: "storytelling" })[0].objective).toBe(
      "storytelling",
    );
  });

  it("accepts explicit weight overrides and keeps the version stamp", () => {
    const ranked = rankMoments(
      [
        candidate({
          id: "a",
          signals: [
            { factor: "hook", score: 1, reasons: ["opens with a question at 00:00"] },
            { factor: "narrative", score: 0, reasons: [] },
            { factor: "standalone", score: 0, reasons: [] },
            { factor: "engagement", score: 0, reasons: [] },
            { factor: "contextDependency", score: 0, reasons: [] },
          ],
        }),
      ],
      {
        weights: { hook: 1, narrative: 0, standalone: 0, engagement: 0, contextDependency: 0 },
        weightsVersion: "custom-7",
      },
    );
    expect(ranked[0].weightsVersion).toBe("custom-7");
    expect(ranked[0].explanation).toContain("opens with a question");
  });

  it("keeps every profile weight-bearing and non-negative", () => {
    for (const [name, weights] of Object.entries(OBJECTIVE_PROFILES)) {
      const sum = SIGNAL_FACTORS.reduce((total, f) => total + weights[f], 0);
      expect(sum).toBeGreaterThan(0);
      expect(sum).toBeCloseTo(1, 5);
      for (const factor of SIGNAL_FACTORS) expect(weights[factor]).toBeGreaterThanOrEqual(0);
      expect(name.length).toBeGreaterThan(0);
    }
    expect(POSITIVE_FACTORS).not.toContain("contextDependency");
  });
});

describe("consolidateCandidates", () => {
  function make(id: string, startSec: number, endSec: number, baseScore: number, detail: string): CandidateMoment {
    const signals = SIGNAL_FACTORS.map((factor) => ({ factor, score: 0.5, reasons: [`r-${factor}`] }));
    return {
      id,
      startSec,
      endSec,
      strategy: "semantic",
      signals,
      evidence: [
        {
          strategy: "semantic",
          factor: "hook",
          score: 0.5,
          detail,
          sourceStartSec: startSec,
          sourceEndSec: endSec,
        },
      ],
      baseScore,
    };
  }

  it("merges heavily overlapping candidates and keeps the stronger window", () => {
    const a = make("a", 10, 50, 0.9, "semantic hook at 00:10");
    const b = make("b", 12, 48, 0.4, "heatmap replay peak at 00:12");

    const merged = consolidateCandidates([b, a]);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe("a");
    expect(merged[0].startSec).toBe(10);
    expect(merged[0].endSec).toBe(50);
    expect(merged[0].baseScore).toBe(0.9);
    expect(merged[0].evidence.map((e) => e.detail)).toEqual([
      "semantic hook at 00:10",
      "heatmap replay peak at 00:12",
    ]);
  });

  it("leaves distinct moments untouched", () => {
    const a = make("a", 0, 30, 0.5, "first");
    const b = make("b", 60, 90, 0.5, "second");
    expect(consolidateCandidates([a, b])).toHaveLength(2);
  });

  it("does not merge a short overlap below the threshold", () => {
    const a = make("a", 0, 60, 0.5, "first");
    const b = make("b", 55, 85, 0.5, "second"); // 5 s of 30 s → 0.17 overlap
    expect(consolidateCandidates([a, b])).toHaveLength(2);
  });

  it("computes overlap relative to the shorter window", () => {
    const a = make("a", 0, 60, 0.5, "x");
    const b = make("b", 50, 70, 0.5, "y");
    expect(overlapRatio(a, b)).toBeCloseTo(0.5, 5);
    expect(overlapRatio(a, make("c", 100, 120, 0.5, "z"))).toBe(0);
  });
});
