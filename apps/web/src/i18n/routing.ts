import { defineRouting } from "next-intl/routing";

/** Supported interface locales. Default English stays unprefixed (`/…`); Arabic lives at `/ar/…`. */
export const locales = ["en", "ar"] as const;

export type AppLocale = (typeof locales)[number];

export function resolveAppLocale(raw: string): AppLocale {
  return (locales as readonly string[]).includes(raw)
    ? (raw as AppLocale)
    : routing.defaultLocale;
}

export const routing = defineRouting({
  locales,
  defaultLocale: "en",
  localePrefix: "as-needed",
});
