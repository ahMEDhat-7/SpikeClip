/**
 * C5 — access gate for `GET /api/metrics` (pure, unit-testable).
 *
 * The endpoint is @Public() for Better Auth (Prometheus has no session), so
 * this gate is the only thing standing between the internet and process/queue
 * telemetry — and nginx proxies ALL of `/api/` to the API, so `/api/metrics`
 * is publicly routed by default. Rules:
 *
 * - `METRICS_TOKEN` set → require `Authorization: Bearer <token>`
 *   (constant-time compare; hashed so length never leaks).
 * - `METRICS_TOKEN` unset + NOT production → open (dev/test convenience).
 * - `METRICS_TOKEN` unset + production → 403 fail-closed with an actionable
 *   message: monitoring must opt in explicitly, never by accident.
 *
 * Runbook: docs/RUNBOOK.md §"Metrics".
 */
import { createHash, timingSafeEqual } from "crypto";

export type MetricsAccess =
  | { ok: true }
  | { ok: false; status: 401 | 403; message: string };

function bearerToken(authorizationHeader: string | undefined): string | undefined {
  const header = authorizationHeader?.trim();
  if (!header) return undefined;
  // Parse the `Bearer` scheme without a regex — the header is untrusted input
  // and the equivalent pattern on it was flagged for ReDoS (CodeQL).
  const scheme = "bearer";
  if (header.length <= scheme.length) return undefined;
  if (header.slice(0, scheme.length).toLowerCase() !== scheme) return undefined;
  let i = scheme.length;
  // Skip exactly one run of whitespace between scheme and token.
  while (i < header.length && /\s/.test(header[i])) i++;
  if (i >= header.length) return undefined;
  return header.slice(i);
}

/** SHA-256 both sides so timingSafeEqual sees equal-length buffers. */
function tokensMatch(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function checkMetricsAccess(params: {
  authorizationHeader: string | undefined;
  configuredToken: string | undefined;
  isProduction: boolean;
}): MetricsAccess {
  const { authorizationHeader, isProduction } = params;
  const configuredToken = params.configuredToken?.trim();

  if (configuredToken) {
    const presented = bearerToken(authorizationHeader);
    if (presented !== undefined && tokensMatch(presented, configuredToken)) {
      return { ok: true };
    }
    return {
      ok: false,
      status: 401,
      message: "Metrics require a valid `Authorization: Bearer <METRICS_TOKEN>` header.",
    };
  }

  if (isProduction) {
    return {
      ok: false,
      status: 403,
      message:
        "Metrics are disabled: set METRICS_TOKEN to expose /api/metrics in production.",
    };
  }

  return { ok: true };
}
