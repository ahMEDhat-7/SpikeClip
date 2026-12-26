import { sanitizeCallbackUrl } from "@/lib/callback-url";

export type AppLocale = "en" | "ar";

/** Routes that require an authenticated session (checked without the locale). */
export const PROTECTED_ROUTES = ["/profile", "/projects", "/organizations"] as const;

/** Strip a leading `/ar` locale prefix and return the locale-free path. */
export function splitLocalePath(pathname: string): { locale: AppLocale; path: string } {
  if (pathname === "/ar" || pathname.startsWith("/ar/")) {
    return { locale: "ar", path: pathname === "/ar" ? "/" : pathname.slice(3) };
  }
  return { locale: "en", path: pathname };
}

/** True when the locale-free path is one of the protected app routes. */
export function isProtectedPath(pathWithoutLocale: string): boolean {
  return PROTECTED_ROUTES.some(
    (route) => pathWithoutLocale === route || pathWithoutLocale.startsWith(`${route}/`),
  );
}

/** Locale-prefixed login path (`/login` for English, `/ar/login` for Arabic). */
export function localizedLoginPath(locale: AppLocale): string {
  return locale === "ar" ? "/ar/login" : "/login";
}

/** Locale-aware fallback callback when the raw location is invalid. */
export function localizedFallbackPath(locale: AppLocale): string {
  return locale === "ar" ? "/ar/projects" : "/projects";
}

/**
 * Build the login URL for an unauthenticated protected request, preserving the
 * localized pathname + query string as a sanitized same-origin `callbackUrl`.
 */
export function buildLoginRedirectPath(input: {
  pathname: string;
  search: string;
  locale: AppLocale;
}): string {
  const callback = sanitizeCallbackUrl(
    `${input.pathname}${input.search}`,
    localizedFallbackPath(input.locale),
  );
  const loginPath = localizedLoginPath(input.locale);
  return `${loginPath}?${new URLSearchParams({ callbackUrl: callback }).toString()}`;
}
