import type { AppLocale } from "./routing";

/**
 * Formatting rules (§6.10): numbers, scores, timecodes and prices use Latin
 * digits in both English and Arabic (`numberingSystem: "latn"`) so scores and
 * timelines match across languages. Dates keep Arabic month names with Latin
 * digits; relative times go through Intl.RelativeTimeFormat the same way.
 */

function intlLocale(locale: AppLocale): string {
  return locale === "ar" ? "ar" : "en-US";
}

export function formatNumber(
  locale: AppLocale,
  value: number,
  options: Intl.NumberFormatOptions = {},
): string {
  return new Intl.NumberFormat(intlLocale(locale), {
    numberingSystem: "latn",
    ...options,
  }).format(value);
}

export function formatDate(
  locale: AppLocale,
  date: Date | number,
  options: Intl.DateTimeFormatOptions = {},
): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    numberingSystem: "latn",
    ...options,
  }).format(date);
}

export function formatRelativeTime(
  locale: AppLocale,
  value: number,
  unit: Intl.RelativeTimeFormatUnit,
  options: Intl.RelativeTimeFormatOptions = {},
): string {
  // `numberingSystem` is supported by ECMA-402 at runtime but missing from
  // older TypeScript `Intl.RelativeTimeFormatOptions` typings.
  const resolvedOptions: Intl.RelativeTimeFormatOptions & { numberingSystem: string } = {
    numberingSystem: "latn",
    ...options,
  };
  return new Intl.RelativeTimeFormat(intlLocale(locale), resolvedOptions).format(value, unit);
}
