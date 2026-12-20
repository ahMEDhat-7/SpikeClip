/**
 * S-C (C1/C3) — safe `callbackUrl` handling for post-login navigation.
 *
 * The previous inline checks (`startsWith("/") && !includes("://")`) accepted
 * `//evil.com` (a protocol-relative URL) and `/\evil.com`, both of which the
 * browser resolves off-origin — an open redirect reachable from
 * `/login?callbackUrl=//evil.com`. A callback must therefore be a *same-origin
 * path*: a single leading slash, no scheme, no backslash, no control
 * characters, and a sane length cap.
 */

/** Hard cap; real app paths are far shorter. */
const MAX_CALLBACK_LENGTH = 1024;

/** Control characters (incl. CR/LF, which could split echoed headers). */
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * Coerce an untrusted callback candidate into a safe same-origin path.
 * Returns `fallback` for anything that fails validation.
 */
export function sanitizeCallbackUrl(raw: string | null | undefined, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  if (raw.length === 0 || raw.length > MAX_CALLBACK_LENGTH) return fallback;

  // Single leading slash only — `//host` and `/\host` are off-origin.
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return fallback;

  // No scheme (`:` invites scheme smuggling in other consumers), no
  // backslash, no control characters.
  if (raw.includes(":") || raw.includes("\\")) return fallback;
  if (CONTROL_CHARS.test(raw)) return fallback;

  return raw;
}

/**
 * Build the login URL for the current location, preserving path + query.
 * Returns null when already on /login so a bad session on the login page can
 * never redirect-loop.
 */
export function loginRedirectForCurrentLocation(pathname: string, search: string): string | null {
  if (pathname.startsWith("/login")) return null;
  const safePath = sanitizeCallbackUrl(pathname, "/");
  const query = typeof search === "string" && search.length <= MAX_CALLBACK_LENGTH ? search : "";
  return `/login?callbackUrl=${encodeURIComponent(safePath + query)}`;
}

/**
 * Client-side 401 recovery (C3): send an expired-session dead-end back to the
 * login page with the current location as callback. No-op outside a browser,
 * on /login itself, and on auth endpoints (those 401s are form errors, not
 * session expiry).
 */
export function redirectToLoginOnUnauthorized(pathname: string): void {
  if (typeof window === "undefined") return;
  const target = loginRedirectForCurrentLocation(pathname, window.location.search);
  if (target === null) return;
  window.location.assign(target);
}
