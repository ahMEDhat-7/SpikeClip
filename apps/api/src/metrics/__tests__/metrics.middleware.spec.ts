import { EventEmitter } from "events";
import type { NextFunction, Request, Response } from "express";
import { createMetricsMiddleware } from "../metrics.middleware";
import type { MetricsService } from "../metrics.service";

describe("createMetricsMiddleware (C5 HTTP RED)", () => {
  const metrics = { recordHttp: jest.fn() };
  const getMetrics = () => metrics as unknown as MetricsService;

  function makeReq(overrides: Partial<Record<string, unknown>> = {}): Request {
    return { method: "GET", ...overrides } as unknown as Request;
  }

  function makeRes(statusCode: number): Response & EventEmitter {
    const res = new EventEmitter() as unknown as Response & EventEmitter;
    (res as unknown as { statusCode: number }).statusCode = statusCode;
    return res;
  }

  beforeEach(() => metrics.recordHttp.mockReset());

  it("records on finish with the Express route template and final status", () => {
    const middleware = createMetricsMiddleware(getMetrics);
    const req = makeReq({ route: { path: "/api/projects/:projectId" } });
    const res = makeRes(200);
    const next = jest.fn();

    middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(metrics.recordHttp).not.toHaveBeenCalled();

    res.emit("finish");
    expect(metrics.recordHttp).toHaveBeenCalledWith(
      "GET",
      "/api/projects/:projectId",
      200,
      expect.any(Number)
    );
    expect(metrics.recordHttp.mock.calls[0][3]).toBeGreaterThanOrEqual(0);
  });

  it("collapses unmatched requests (Better Auth, 404s) into one bounded label", () => {
    const middleware = createMetricsMiddleware(getMetrics);
    const req = makeReq(); // no route — Express never matched a route object
    const res = makeRes(404);

    middleware(req, res, jest.fn());
    res.emit("finish");

    expect(metrics.recordHttp).toHaveBeenCalledWith("GET", "unmatched", 404, expect.any(Number));
  });

  it("never throws when metrics resolution or recording fails", () => {
    const middleware = createMetricsMiddleware(() => {
      throw new Error("container not ready");
    });
    const req = makeReq({ route: { path: "/api/health" } });
    const res = makeRes(200);

    expect(() => {
      middleware(req, res, jest.fn());
      res.emit("finish");
    }).not.toThrow();
  });
});
