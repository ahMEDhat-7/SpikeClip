import { Logger, type ExecutionContext } from "@nestjs/common";
import { of } from "rxjs";
import { LoggingInterceptor } from "./logging.interceptor";

describe("LoggingInterceptor", () => {
  afterEach(() => jest.restoreAllMocks());

  function invoke(request: Record<string, unknown>) {
    const response = { statusCode: 200, setHeader: jest.fn() };
    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ExecutionContext;
    const interceptor = new LoggingInterceptor();
    interceptor.intercept(context, { handle: () => of("ok") }).subscribe();
    return response;
  }

  it("logs a validated correlation id and route template without query secrets", () => {
    const log = jest.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
    const response = invoke({
      method: "GET",
      route: { path: "/media/:id" },
      originalUrl: "/media/abc?signature=super-secret",
      headers: { "x-request-id": "req-123" },
    });

    expect(response.setHeader).toHaveBeenCalledWith("x-request-id", "req-123");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("requestId=req-123"));
    expect(log.mock.calls[0]?.[0]).toContain("/media/:id");
    expect(log.mock.calls[0]?.[0]).not.toContain("super-secret");
  });

  it("replaces an unsafe caller-supplied request id", () => {
    const log = jest.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
    const response = invoke({
      method: "GET",
      path: "/health",
      url: "/health",
      headers: { "x-request-id": "bad\nforged-log-line" },
    });

    const requestId = response.setHeader.mock.calls[0]?.[1];
    expect(typeof requestId).toBe("string");
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(log.mock.calls[0]?.[0]).toContain("requestId=" + requestId);
  });
});
