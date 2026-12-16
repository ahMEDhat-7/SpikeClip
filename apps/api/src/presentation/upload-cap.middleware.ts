/**
 * C3 — platform upload ceiling (PRD §16 decision record: "2 GiB max upload,
 * enforced server-side on every acquisition and upload path").
 *
 * A plain Express middleware registered in `main.ts` BEFORE Nest's body
 * parsers, so an oversized request is rejected from its declared
 * `Content-Length` without buffering a single byte. It is the outer bound:
 * every multipart endpoint additionally sets a multer `fileSize` limit
 * (video ≤ 500 MB, music ≤ 10 MB — product limits below the ceiling), so
 * the endpoint limit always fires first for those routes and this middleware
 * is the safety net for any future route that forgets one.
 *
 * Chunked uploads carry no Content-Length and skip this pre-check; they are
 * bounded by the per-endpoint multer limit instead (every current multipart
 * route sets one).
 *
 * The response matches the `GlobalExceptionFilter` envelope.
 */
import { MAX_UPLOAD_SIZE_BYTES } from "@spikeclip/shared";
import type { NextFunction, Request, Response } from "express";

function formatLimit(bytes: number): string {
  const gib = 1024 * 1024 * 1024;
  if (bytes % gib === 0) return `${bytes / gib} GiB`;
  const mib = 1024 * 1024;
  if (bytes % mib === 0) return `${bytes / mib} MB`;
  return `${bytes} bytes`;
}

export function uploadCapMiddleware(req: Request, res: Response, next: NextFunction): void {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_SIZE_BYTES) {
    res.status(413).json({
      statusCode: 413,
      message: `File too large: the maximum upload size is ${formatLimit(MAX_UPLOAD_SIZE_BYTES)}. Please upload a smaller file.`,
      timestamp: new Date().toISOString(),
      path: req.originalUrl.split("?")[0],
    });
    return;
  }
  next();
}
