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

  it("accepts staging without applying production-only storage requirements", () => {
    expect(
      validateRuntimeEnvironment({
        NODE_ENV: "staging",
        STORAGE_DRIVER: "local",
        FRONTEND_URL: "http://51.107.74.80",
      }),
    ).toMatchObject({ NODE_ENV: "staging", STORAGE_DRIVER: "local" });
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

  it("rejects production defaults and missing durable storage without echoing secret values", () => {
    const env = {
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://user:pass@db.example:5432/spikeclip",
      FRONTEND_URL: "https://app.example",
      BACKEND_URL: "https://api.example",
      ALLOWED_ORIGINS: "https://app.example",
      STORAGE_DRIVER: "local",
      JWT_SECRET: "spikeclips-dev-jwt-secret-change-in-production",
      CLIP_SIGNING_SECRET: "spikeclips-dev-signing-secret-change-in-production",
      TOKEN_ENCRYPTION_KEY: "not-a-key",
      METRICS_TOKEN: "short",
      REDIS_PASSWORD: "short",
    };
    try {
      validateRuntimeEnvironment(env);
      throw new Error("expected production validation to fail");
    } catch (error) {
      expect((error as Error).message).toContain("STORAGE_DRIVER");
      expect((error as Error).message).not.toContain(env.JWT_SECRET);
      expect((error as Error).message).not.toContain(env.CLIP_SIGNING_SECRET);
    }
  });

  it("rejects documented placeholder Stripe prices in production", () => {
    expect(() => validateRuntimeEnvironment({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://user:pass@db.example:5432/spikeclip",
      FRONTEND_URL: "https://app.example",
      BACKEND_URL: "https://api.example",
      ALLOWED_ORIGINS: "https://app.example",
      STORAGE_DRIVER: "minio",
      MINIO_ENDPOINT: "minio.internal",
      MINIO_ACCESS_KEY: "spikeclip-prod-access",
      MINIO_SECRET_KEY: "a-strong-minio-secret-with-more-than-24",
      REDIS_PASSWORD: "a-strong-redis-password",
      BETTER_AUTH_SECRET: "a".repeat(48),
      CLIP_SIGNING_SECRET: "b".repeat(48),
      TOKEN_ENCRYPTION_KEY: "c".repeat(64),
      METRICS_TOKEN: "d".repeat(48),
      STRIPE_SECRET_KEY: "sk_live_example",
      STRIPE_WEBHOOK_SECRET: "whsec_example",
      STRIPE_PRO_MONTHLY_PRICE_ID: "price_pro_monthly",
      STRIPE_PRO_YEARLY_PRICE_ID: "price_pro_yearly",
      STRIPE_TEAM_MONTHLY_PRICE_ID: "price_team_monthly",
      STRIPE_TEAM_YEARLY_PRICE_ID: "price_team_yearly",
    })).toThrow(/STRIPE_PRO_MONTHLY_PRICE_ID/);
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
