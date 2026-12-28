import { parseSourceDuration, formatDurationHuman } from "../duration";

/**
 * C3 — source duration parsing (PRD §16 "3 hours max source duration").
 * Both provider shapes must parse to the same seconds value, and unknown
 * must stay distinguishable from zero.
 */

describe("parseSourceDuration", () => {
  it("parses YouTube ISO 8601 durations", () => {
    expect(parseSourceDuration("PT30S")).toBe(30);
    expect(parseSourceDuration("PT15M")).toBe(900);
    expect(parseSourceDuration("PT1H2M30S")).toBe(3_750);
    expect(parseSourceDuration("PT2H")).toBe(7_200);
    expect(parseSourceDuration("P1DT2H")).toBe(93_600);
  });

  it("parses numeric seconds (number and numeric string)", () => {
    expect(parseSourceDuration(1_234)).toBe(1_234);
    expect(parseSourceDuration(1_234.6)).toBe(1_235);
    expect(parseSourceDuration("3600")).toBe(3_600);
    expect(parseSourceDuration("0")).toBe(0);
    expect(parseSourceDuration(0)).toBe(0);
  });

  it("returns null for unknown or unparseable values", () => {
    expect(parseSourceDuration(null)).toBeNull();
    expect(parseSourceDuration(undefined)).toBeNull();
    expect(parseSourceDuration("")).toBeNull();
    expect(parseSourceDuration("   ")).toBeNull();
    expect(parseSourceDuration("not-a-duration")).toBeNull();
    expect(parseSourceDuration("P")).toBeNull();
    expect(parseSourceDuration("PT")).toBeNull();
    expect(parseSourceDuration(-5)).toBeNull();
    expect(parseSourceDuration(Number.NaN)).toBeNull();
  });
});

describe("formatDurationHuman", () => {
  it("formats actionable messages", () => {
    expect(formatDurationHuman(14_400)).toBe("4h");
    expect(formatDurationHuman(14_400 + 1_200)).toBe("4h 20m");
    expect(formatDurationHuman(2_700)).toBe("45m");
    expect(formatDurationHuman(90)).toBe("1m 30s");
    expect(formatDurationHuman(45)).toBe("45s");
  });
});
