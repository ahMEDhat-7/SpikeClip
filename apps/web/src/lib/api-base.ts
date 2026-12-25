/**
 * Resolve the browser-facing API base URL.
 *
 * Defaults to the same-origin `/api` proxy (matching `apps/web/src/app/api/[...path]/route.ts`
 * and the app's `connect-src 'self'` CSP). If a cross-origin loopback URL (such as
 * `http://localhost:3001`) was baked in at build time via `NEXT_PUBLIC_API_URL`, fall back
 * to `/api` so browser requests work behind hosted previews and strict CSP without trying
 * to reach an unreachable host.
 */
export function resolveApiBase(configured?: string): string {
  const trimmed = configured?.trim();
  if (!trimmed) return "/api";

  if (typeof window !== "undefined") {
    try {
      const parsed = new URL(trimmed, window.location.origin);
      const isLoopback =
        parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
      if (parsed.origin !== window.location.origin && isLoopback) {
        return "/api";
      }
    } catch {
      return "/api";
    }
  }

  return trimmed.replace(/\/+$/, "");
}

export function getApiBase(): string {
  return resolveApiBase(process.env.NEXT_PUBLIC_API_URL);
}
