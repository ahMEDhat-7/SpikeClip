/**
 * M1-10 — v1 render-download signer (C-15, §13.2, TECH-16).
 *
 * A NEW authorized adapter beside the legacy `LocalStorageService` issuer
 * (the legacy route/stays unchanged). Same HMAC-SHA256 algorithm and
 * `CLIP_SIGNING_SECRET` as legacy, but:
 *
 * - Signs the pair `renderId:expires` (legacy signs `storageKey:expires`)
 *   — different signing material, so a legacy key can never mint a v1
 *   file URL and vice-versa (domain separation).
 * - TTL default 60 s, clamped to [30, 300] (`DOWNLOAD_URL_TTL_SECONDS`).
 * - `expires` on verify must be a future integer Unix-seconds value no
 *   further than `maxTtl` from now; malformed/expired → rejected.
 * - `name` (download filename) is part of the URL but NOT part of the
 *   signature — it is display-only metadata for `Content-Disposition`.
 *
 * The signed URL never appears in logs, telemetry or JSON bodies.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { Injectable } from "@nestjs/common";

export const V1_DEFAULT_DOWNLOAD_TTL_SEC = 60;
export const V1_MIN_DOWNLOAD_TTL_SEC = 30;
export const V1_MAX_DOWNLOAD_TTL_SEC = 300;

/** `DOWNLOAD_URL_TTL_SECONDS` → clamped, valid TTL. Never reads env directly. */
export function resolveTtlSeconds(raw: string | undefined): number {
  if (raw === undefined || raw === "") return V1_DEFAULT_DOWNLOAD_TTL_SEC;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return V1_DEFAULT_DOWNLOAD_TTL_SEC;
  return Math.min(V1_MAX_DOWNLOAD_TTL_SEC, Math.max(V1_MIN_DOWNLOAD_TTL_SEC, n));
}

export interface V1SignedDownload {
  readonly url: string;
  readonly expires: number; // Unix seconds
  readonly signature: string; // 32 hex
}

@Injectable()
export class V1RenderDownloadSigner {
  constructor(private readonly readSecret: () => string) {}

  /** TTL from env, clamped (TEST-API-SIGNER). */
  ttlSeconds(envValue?: string): number {
    return resolveTtlSeconds(envValue ?? process.env.DOWNLOAD_URL_TTL_SECONDS);
  }

  /**
   * Issue a v1 file URL. `renderId` is the `RenderJob` row id; `name` is
   * the display filename (already validated safe by the caller).
   */
  issue(renderId: string, name: string, ttlSec?: number): V1SignedDownload {
    const ttl = ttlSec ?? this.ttlSeconds();
    const expires = Math.floor(Date.now() / 1000) + ttl;
    const signature = this.hmac(`${renderId}:${expires}`);
    const base = this.baseUrl();
    const nameQuery = name === "" ? "" : `&name=${encodeURIComponent(name)}`;
    return {
      url: `${base}/api/v1/renders/${encodeURIComponent(renderId)}/file?expires=${expires}&sig=${signature}${nameQuery}`,
      expires,
      signature,
    };
  }

  /**
   * Verify a presented `expires`+`sig` for a `renderId`. Rejects
   * malformed `expires` (non-integer / not a future second / beyond max
   * window) with `kind: "expired"`; bad signature → `kind: "invalid"`.
   */
  verify(
    renderId: string,
    expiresRaw: string | undefined,
    sig: string | undefined,
  ): { readonly ok: boolean; readonly kind?: "expired" | "invalid" } {
    if (expiresRaw === undefined || sig === undefined) return { ok: false, kind: "invalid" };
    if (!/^[0-9]+$/.test(expiresRaw)) return { ok: false, kind: "invalid" };
    const expires = Number.parseInt(expiresRaw, 10);
    if (!Number.isSafeInteger(expires)) return { ok: false, kind: "invalid" };
    const now = Math.floor(Date.now() / 1000);
    if (expires <= now) return { ok: false, kind: "expired" };
    if (expires > now + V1_MAX_DOWNLOAD_TTL_SEC) return { ok: false, kind: "expired" };
    const expected = this.hmac(`${renderId}:${expires}`);
    if (!this.timingSafeHexEqual(sig, expected)) return { ok: false, kind: "invalid" };
    return { ok: true };
  }

  private hmac(message: string): string {
    const secret = this.readSecret();
    return createHmac("sha256", secret).update(message).digest("hex").slice(0, 32);
  }

  private timingSafeHexEqual(a: string, b: string): boolean {
    try {
      return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
    } catch {
      return false;
    }
  }

  /**
   * Public base for the file URL. `CLIPS_BASE_URL` carries the global
   * `api` prefix (legacy URLs are `${CLIPS_BASE_URL}/clips/download/...`),
   * so the prefix is stripped here and re-added exactly once as
   * `/api/v1/...` — no doubled prefix.
   */
  private baseUrl(): string {
    const configured = process.env.CLIPS_BASE_URL;
    const raw = configured && configured !== "" ? configured : `http://localhost:${process.env.PORT || 3001}`;
    return raw.replace(/\/+api\/?$/, "");
  }
}
