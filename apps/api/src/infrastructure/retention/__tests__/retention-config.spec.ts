import { RETENTION_DEFAULTS, parseRetentionConfig } from "../retention-config";

/**
 * C3b — retention windows (PRD §16): defaults are the locked decision-record
 * values, and a malformed window fails fast instead of silently disabling a
 * purge.
 */

describe("parseRetentionConfig", () => {
  it("uses the PRD §16 defaults when nothing is set", () => {
    expect(parseRetentionConfig({})).toEqual(RETENTION_DEFAULTS);
    expect(parseRetentionConfig({})).toEqual({ sourceDays: 30, renderDays: 90, auditDays: 365 });
  });

  it("treats empty strings as unset (docker-compose often sets empty vars)", () => {
    expect(
      parseRetentionConfig({ RETENTION_SOURCE_DAYS: "", RETENTION_RENDER_DAYS: "  " }),
    ).toEqual(RETENTION_DEFAULTS);
  });

  it("accepts explicit non-negative integer windows", () => {
    expect(
      parseRetentionConfig({
        RETENTION_SOURCE_DAYS: "7",
        RETENTION_RENDER_DAYS: "0",
        RETENTION_AUDIT_DAYS: "30",
      }),
    ).toEqual({ sourceDays: 7, renderDays: 0, auditDays: 30 });
  });

  it.each([
    ["RETENTION_SOURCE_DAYS", "abc"],
    ["RETENTION_RENDER_DAYS", "-1"],
    ["RETENTION_AUDIT_DAYS", "3.5"],
    ["RETENTION_SOURCE_DAYS", "10d"],
  ])("fails fast on %s=%s", (key, value) => {
    expect(() => parseRetentionConfig({ [key]: value })).toThrow(key);
  });
});
