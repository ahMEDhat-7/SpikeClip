/**
 * Name of the httpOnly session cookie issued by Better Auth.
 *
 * Contract with the API: `apps/api/src/infrastructure/auth/better-auth.config.ts`
 * pins `advanced.cookiePrefix` to `"better-auth"`, and Better Auth appends
 * `.session_token`. Verified against a live sign-up response:
 * `better-auth.session_token=...; Path=/; HttpOnly; SameSite=Lax`.
 *
 * Used by the Next.js 16 proxy (`proxy.ts`, formerly middleware) for route
 * protection and by the `/api` proxy (pre-flight check before forwarding to
 * the API).
 */
export const SESSION_COOKIE_NAME = "better-auth.session_token";
