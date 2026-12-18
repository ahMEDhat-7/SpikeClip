/**
 * C5 — HTTP RED recording middleware.
 *
 * Registered in `main.ts` as a plain Express middleware (same style as the
 * C3 upload-cap middleware), so it observes EVERY response — Nest routes,
 * Better Auth handlers and Express-level 404s alike. It only attaches a
 * `finish` listener; it never modifies or delays the response.
 *
 * The route label is the Express route TEMPLATE (`/api/projects/:projectId`)
 * read at finish time (routing has happened by then); anything without a
 * matched route — Better Auth, unknown paths — collapses into the single
 * bounded `unmatched` label. Raw URLs are never used (cardinality).
 */
import { Logger } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import type { MetricsService } from "./metrics.service";

const logger = new Logger("MetricsMiddleware");
const UNMATCHED_ROUTE = "unmatched";

function routeTemplate(req: Request): string {
  const route = (req as Request & { route?: unknown }).route;
  if (
    typeof route === "object" &&
    route !== null &&
    "path" in route &&
    typeof (route as { path?: unknown }).path === "string"
  ) {
    return (route as { path: string }).path;
  }
  return UNMATCHED_ROUTE;
}

/**
 * @param getMetrics lazily resolves the service — providers are only
 *   instantiated during `app.init()` (which `listen()` triggers), while this
 *   middleware is registered before that.
 */
export function createMetricsMiddleware(
  getMetrics: () => MetricsService
): (req: Request, res: Response, next: NextFunction) => void {
  let cached: MetricsService | undefined;

  return (req, res, next) => {
    const startedAt = process.hrtime.bigint();
    res.once("finish", () => {
      try {
        const metrics = cached ?? (cached = getMetrics());
        const durationSeconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
        metrics.recordHttp(req.method, routeTemplate(req), res.statusCode, durationSeconds);
      } catch (err) {
        // Observability must never affect request handling.
        logger.warn(`failed to record HTTP metrics: ${err}`);
      }
    });
    next();
  };
}
