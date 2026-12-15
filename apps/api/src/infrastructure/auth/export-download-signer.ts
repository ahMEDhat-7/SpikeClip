/**
 * B4 — export-package download signer (FR-017).
 *
 * Same HMAC-SHA256 construction as the legacy clip issuer and the v1 render
 * signer, but over the message `export:<exportId>:expires` — domain-separated
 * so a signature minted for a render (or a legacy clip key) can never be
 * replayed against an export file URL, or vice versa.
 *
 * - TTL from `DOWNLOAD_URL_TTL_SECONDS`, clamped to [30, 300] s.
 * - `expires` must be a future integer Unix-seconds value within the window.
 * - The signature covers the export id only; the filename is display metadata.
 * - The URL is never logged or returned by list/detail responses.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { Injectable } from "@nestjs/common";

export const EXPORT_DOWNLOAD_TTL_MIN_SEC = 30;
export const EXPORT_DOWNLOAD_TTL_MAX_SEC = 300;
export const EXPORT_DOWNLOAD_TTL_DEFAULT_SEC = 120;

export interface ExportSignedDownload {
  readonly url: string;
  readonly expires: number; // Unix seconds
  readonly signature: string; // 32 hex
}

export interface ExportDownloadVerdict {
  readonly ok: boolean;
  readonly kind?: "expired" | "invalid";
}

function clampTtl(raw: string | undefined): number {
  const n = raw === undefined ? Number.NaN : Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return EXPORT_DOWNLOAD_TTL_DEFAULT_SEC;
  return Math.min(EXPORT_DOWNLOAD_TTL_MAX_SEC, Math.max(EXPORT_DOWNLOAD_TTL_MIN_SEC, n));
}

@Injectable()
export class ExportDownloadSigner {
  constructor(private readonly readSecret: () => string) {}

  ttlSeconds(envValue?: string): number {
    return clampTtl(envValue ?? process.env.DOWNLOAD_URL_TTL_SECONDS);
  }

  issue(projectId: string, exportId: string, name: string, ttlSec?: number): ExportSignedDownload {
    const ttl = ttlSec ?? this.ttlSeconds();
    const expires = Math.floor(Date.now() / 1000) + ttl;
    const signature = this.hmac(`export:${exportId}:${expires}`);
    const base = this.baseUrl();
    const nameQuery = name === "" ? "" : `&name=${encodeURIComponent(name)}`;
    return {
      url:
        `${base}/api/projects/${encodeURIComponent(projectId)}/exports/` +
        `${encodeURIComponent(exportId)}/file?expires=${expires}&sig=${signature}${nameQuery}`,
      expires,
      signature,
    };
  }

  verify(exportId: string, expiresRaw: string | undefined, sig: string | undefined): ExportDownloadVerdict {
    if (expiresRaw === undefined || sig === undefined) return { ok: false, kind: "invalid" };
    if (!/^[0-9]+$/.test(expiresRaw)) return { ok: false, kind: "invalid" };
    const expires = Number.parseInt(expiresRaw, 10);
    if (!Number.isSafeInteger(expires)) return { ok: false, kind: "invalid" };
    const now = Math.floor(Date.now() / 1000);
    if (expires <= now) return { ok: false, kind: "expired" };
    if (expires > now + EXPORT_DOWNLOAD_TTL_MAX_SEC) return { ok: false, kind: "expired" };
    const expected = this.hmac(`export:${exportId}:${expires}`);
    if (!this.timingSafeHexEqual(sig, expected)) return { ok: false, kind: "invalid" };
    return { ok: true };
  }

  private hmac(message: string): string {
    return createHmac("sha256", this.readSecret()).update(message).digest("hex").slice(0, 32);
  }

  private timingSafeHexEqual(a: string, b: string): boolean {
    try {
      return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
    } catch {
      return false;
    }
  }

  /** `CLIPS_BASE_URL` carries the global `/api` suffix — strip it once. */
  private baseUrl(): string {
    const configured = process.env.CLIPS_BASE_URL;
    const raw = configured && configured !== "" ? configured : `http://localhost:${process.env.PORT || 3001}`;
    return raw.replace(/\/+api\/?$/, "");
  }
}
