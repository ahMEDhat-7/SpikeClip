/**
 * C5 (audit S-5) — `GET /api/metrics`, the Prometheus scrape endpoint.
 *
 * @Public() because Prometheus authenticates with a bearer token, not a
 * Better Auth session; `checkMetricsAccess` is the gate (fail-closed in
 * production). The response is the raw exposition text from the private
 * registry in MetricsService — queue gauges are refreshed on every scrape.
 */
import { Controller, Get, Headers, Res, ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { Public } from "../infrastructure/auth/public.decorator";
import { MetricsService } from "./metrics.service";
import { checkMetricsAccess } from "./metrics-access";

@ApiTags("Metrics")
@Controller("metrics")
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: "Prometheus metrics",
    description:
      "Prometheus text exposition (HTTP RED metrics, BullMQ queue depths, process metrics). " +
      "Requires `Authorization: Bearer <METRICS_TOKEN>` when METRICS_TOKEN is set, and is " +
      "disabled with 403 in production when no token is configured.",
  })
  @ApiResponse({ status: 200, description: "Prometheus exposition text (text/plain)" })
  @ApiResponse({ status: 401, description: "Missing or invalid METRICS_TOKEN bearer" })
  @ApiResponse({ status: 403, description: "Production without METRICS_TOKEN configured" })
  async scrape(
    @Headers("authorization") authorization: string | undefined,
    @Res({ passthrough: true }) res: Response
  ): Promise<string> {
    const verdict = checkMetricsAccess({
      authorizationHeader: authorization,
      configuredToken: process.env.METRICS_TOKEN?.trim() || undefined,
      isProduction: process.env.NODE_ENV?.toLowerCase() === "production",
    });
    if (!verdict.ok) {
      throw verdict.status === 401
        ? new UnauthorizedException(verdict.message)
        : new ForbiddenException(verdict.message);
    }

    const { contentType, body } = await this.metrics.render();
    res.type(contentType);
    return body;
  }
}
