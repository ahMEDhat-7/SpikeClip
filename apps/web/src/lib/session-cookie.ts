/**
 * Name of the httpOnly session cookie issued by Better Auth.
 *
 * Contract with the API: `apps/api/src/infrastructure/auth/better-auth.config.ts`
 * pins `advanced.cookiePrefix` to `"better-auth"`, and Better Auth appends
 * `.session_token`. When `baseURL` is HTTPS, Better Auth also prepends
 * `__Secure-` and sets the `Secure` attribute; on HTTP localhost/dev it does
 * not. Verified against live sign-up responses in both modes.
 *
 * Use `readSessionCookie` in the Next.js proxy and `/api` proxy so both forms
 * are accepted without weakening the `Secure` prefix on HTTPS.
 */
export const SESSION_COOKIE_NAME = "better-auth.session_token";
export const SECURE_SESSION_COOKIE_NAME = `__Secure-${SESSION_COOKIE_NAME}`;

export function readSessionCookie(cookies: {
  get(name: string): { value: string } | undefined;
}): string | undefined {
  return (
    cookies.get(SECURE_SESSION_COOKIE_NAME)?.value ??
    cookies.get(SESSION_COOKIE_NAME)?.value
  );
}
