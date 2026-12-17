import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import type { Response } from "express";
import { MetricsController } from "../metrics.controller";
import type { MetricsService } from "../metrics.service";

describe("MetricsController (C5 scrape endpoint)", () => {
  const metrics = { render: jest.fn() };
  const controller = new MetricsController(metrics as unknown as MetricsService);
  let res: { type: jest.Mock; };
  const originalEnv = {
    NODE_ENV: process.env.NODE_ENV,
    METRICS_TOKEN: process.env.METRICS_TOKEN,
  };

  beforeEach(() => {
    metrics.render.mockReset().mockResolvedValue({
      contentType: "text/plain; version=0.0.4; charset=utf-8",
      body: "spikeclip_build_info 1\n",
    });
    res = { type: jest.fn() };
    delete process.env.METRICS_TOKEN;
  });

  afterAll(() => {
    restoreEnv("NODE_ENV", originalEnv.NODE_ENV);
    restoreEnv("METRICS_TOKEN", originalEnv.METRICS_TOKEN);
  });

  function restoreEnv(name: "NODE_ENV" | "METRICS_TOKEN", value: string | undefined): void {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }

  it("serves the exposition text outside production without a token", async () => {
    const body = await controller.scrape(undefined, res as unknown as Response);

    expect(body).toBe("spikeclip_build_info 1\n");
    expect(res.type).toHaveBeenCalledWith("text/plain; version=0.0.4; charset=utf-8");
    expect(metrics.render).toHaveBeenCalledTimes(1);
  });

  it("accepts the configured bearer token", async () => {
    process.env.METRICS_TOKEN = "topsecret";

    const body = await controller.scrape("Bearer topsecret", res as unknown as Response);

    expect(body).toContain("spikeclip_build_info");
  });

  it("rejects a wrong bearer with 401", async () => {
    process.env.METRICS_TOKEN = "topsecret";

    await expect(controller.scrape("Bearer nope", res as unknown as Response)).rejects.toBeInstanceOf(
      UnauthorizedException
    );
    expect(metrics.render).not.toHaveBeenCalled();
  });

  it("fails closed with 403 in production when no token is configured", async () => {
    process.env.NODE_ENV = "production";

    await expect(controller.scrape(undefined, res as unknown as Response)).rejects.toBeInstanceOf(
      ForbiddenException
    );
    expect(metrics.render).not.toHaveBeenCalled();
  });
});
