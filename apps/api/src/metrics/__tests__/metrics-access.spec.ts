import { checkMetricsAccess } from "../metrics-access";

describe("checkMetricsAccess (C5 metrics gate)", () => {
  it("allows unauthenticated scrapes outside production when no token is set", () => {
    expect(
      checkMetricsAccess({ authorizationHeader: undefined, configuredToken: undefined, isProduction: false })
    ).toEqual({ ok: true });
  });

  it("fails closed in production when METRICS_TOKEN is not configured", () => {
    const result = checkMetricsAccess({
      authorizationHeader: undefined,
      configuredToken: undefined,
      isProduction: true,
    });
    expect(result).toEqual({
      ok: false,
      status: 403,
      message: expect.stringContaining("set METRICS_TOKEN"),
    });
  });

  it("rejects a missing bearer when a token is configured", () => {
    const result = checkMetricsAccess({
      authorizationHeader: undefined,
      configuredToken: "s3cret",
      isProduction: false,
    });
    expect(result).toEqual({ ok: false, status: 401, message: expect.stringContaining("Bearer") });
  });

  it("rejects a non-bearer scheme when a token is configured", () => {
    const result = checkMetricsAccess({
      authorizationHeader: "Basic dXNlcjpwYXNz",
      configuredToken: "s3cret",
      isProduction: false,
    });
    expect(result).toMatchObject({ ok: false, status: 401 });
  });

  it("rejects a wrong token", () => {
    const result = checkMetricsAccess({
      authorizationHeader: "Bearer wrong-token",
      configuredToken: "s3cret",
      isProduction: true,
    });
    expect(result).toMatchObject({ ok: false, status: 401 });
  });

  it("accepts the correct bearer even in production", () => {
    expect(
      checkMetricsAccess({
        authorizationHeader: "Bearer s3cret",
        configuredToken: "s3cret",
        isProduction: true,
      })
    ).toEqual({ ok: true });
  });

  it("treats a blank configured token as unconfigured", () => {
    expect(
      checkMetricsAccess({ authorizationHeader: undefined, configuredToken: "   ", isProduction: false })
    ).toEqual({ ok: true });
  });
});
