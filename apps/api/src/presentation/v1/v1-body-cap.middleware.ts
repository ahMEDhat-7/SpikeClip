/**
 * M1-10 — v1 request-body cap middleware (D1, §14.2).
 *
 * Rejects v1 requests whose declared `Content-Length` exceeds 1 MiB with
 * `413 PAYLOAD_TOO_LARGE` BEFORE body parsing (TEST-API-BODYCAP). Applies
 * only to `/api/v1/**`; legacy routes are untouched.
 *
 * The response is written as RFC 9457 problem+json (same shape the v1
 * filter emits) so a capped request never reaches the JSON parser or the
 * global filter.
 */
import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

/** 1 MiB (D1). */
export const V1_MAX_BODY_BYTES = 1024 * 1024;

export const V1_BODY_CAP_PATH_PREFIX = "/api/v1";

export function v1BodyCapMiddleware(req: Request, res: Response, next: NextFunction): void {
  const path = req.originalUrl.split("?")[0] ?? "";
  if (!path.startsWith(V1_BODY_CAP_PATH_PREFIX)) {
    next();
    return;
  }
  const declared = Number(req.headers["content-length"]);
  // Absent Content-Length (chunked) is NOT rejected here: Express' body
  // parser still bounds what it can parse, and the JSON 1 MiB rule is a
  // declared-size rule. A chunked body over the cap is rejected by the
  // parser with a 4xx — acceptable (the gate covers declared-size 413).
  if (Number.isFinite(declared) && declared > V1_MAX_BODY_BYTES) {
    const traceId: string =
      (typeof req.header("x-request-id") === "string" ? req.header("x-request-id") : "") ||
      randomUUID();
    res.setHeader("x-trace-id", traceId);
    res
      .status(413)
      .set("Content-Type", "application/problem+json")
      .json({
        type: "about:blank",
        title: "Payload too large",
        status: 413,
        detail: "Request body exceeds the 1 MiB limit.",
        code: "PAYLOAD_TOO_LARGE",
        traceId,
      });
    return;
  }
  next();
}
