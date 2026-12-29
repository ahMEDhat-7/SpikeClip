import { validateRuntimeEnvironment } from "./runtime-env";

describe("validateRuntimeEnvironment", () => {
  it("accepts a valid local development environment", () => {
    expect(
      validateRuntimeEnvironment({
        NODE_ENV: "development",
        PORT: "3001",
        DATABASE_URL: "postgresql://user:pass@localhost:5432/spikeclip",
        REDIS_PORT: "6379",
        FRONTEND_URL: "http://localhost:3000",
        ALLOWED_ORIGINS: "http://localhost:3000",
        RETENTION_SOURCE_DAYS: "30",
        RETENTION_RENDER_DAYS: "90",
        RETENTION_AUDIT_DAYS: "365",
        WORKER_CLASSES: "network,compute",
      }),
    ).toMatchObject({ PORT: "3001", WORKER_CLASSES: "network,compute" });
  });

  it.each([
    ["PORT", "0"],
    ["PORT", "65536"],
    ["REDIS_PORT", "not-a-port"],
    ["DATABASE_URL", "https://example.com/db"],
    ["FRONTEND_URL", "not a url"],
    ["ALLOWED_ORIGINS", "https://good.example,not-an-origin"],
    ["RETENTION_SOURCE_DAYS", "-1"],
    ["RETENTION_RENDER_DAYS", "3651"],
    ["WORKER_CLASSES", "network,typo"],
    ["WORKER_CLASSES", "none,render"],
  ])("rejects invalid %s without exposing its value", (key, value) => {
    expect(() => validateRuntimeEnvironment({ [key]: value })).toThrow(
      new RegExp(key),
    );
    try {
      validateRuntimeEnvironment({ [key]: value });
    } catch (error) {
      expect((error as Error).message).not.toContain(value);
    }
  });

  it("preserves unrelated environment values for existing consumers", () => {
    expect(
      validateRuntimeEnvironment({
        CUSTOM_PROVIDER_SETTING: "preserved",
        JWT_SECRET: "do-not-transform",
      }),
    ).toMatchObject({
      CUSTOM_PROVIDER_SETTING: "preserved",
      JWT_SECRET: "do-not-transform",
    });
  });

  it("allows intentionally empty optional credentials", () => {
    expect(
      validateRuntimeEnvironment({
        RESEND_API_KEY: "",
        STRIPE_SECRET_KEY: "",
        DATABASE_URL: "postgresql://user:pass@localhost:5432/spikeclip",
      }),
    ).toMatchObject({ RESEND_API_KEY: "", STRIPE_SECRET_KEY: "" });
  });
});
