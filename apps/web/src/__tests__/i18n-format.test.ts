import { formatDate, formatNumber, formatRelativeTime } from "@/i18n/format";

const ARABIC_INDIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/;
const ARABIC_LETTERS = /[\u0600-\u06FF]/;

describe("i18n formatting (§6.10)", () => {
  it("formats numbers with Latin digits in both locales", () => {
    const en = formatNumber("en", 1234.5);
    const ar = formatNumber("ar", 1234.5);
    expect(en).toContain("1,234.5");
    expect(ar).not.toMatch(ARABIC_INDIC_DIGITS);
    expect(ar).toContain("1");
  });

  it("formats dates with Latin digits and localized month names", () => {
    const date = new Date("2026-12-26T12:00:00Z");
    const options: Intl.DateTimeFormatOptions = {
      timeZone: "UTC",
      day: "numeric",
      month: "long",
      year: "numeric",
    };
    const en = formatDate("en", date, options);
    const ar = formatDate("ar", date, options);
    expect(en).toContain("December");
    expect(ar).toMatch(ARABIC_LETTERS);
    expect(ar).not.toMatch(ARABIC_INDIC_DIGITS);
  });

  it("formats relative times with Latin digits in Arabic", () => {
    const en = formatRelativeTime("en", -5, "day");
    const ar = formatRelativeTime("ar", -5, "day");
    expect(en).toContain("5");
    expect(ar).toContain("5");
    expect(ar).toMatch(ARABIC_LETTERS);
    expect(ar).not.toMatch(ARABIC_INDIC_DIGITS);
  });
});
