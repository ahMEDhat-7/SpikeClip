import { z } from "zod";

const optionalUrl = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().url().optional(),
);

const optionalInteger = (min: number, max: number) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().regex(/^\d+$/).optional().refine(
      (value) => value === undefined || (Number(value) >= min && Number(value) <= max),
    ),
  );

const runtimeEnvironmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "staging", "production"]).optional(),
  PORT: optionalInteger(1, 65_535),
  DATABASE_URL: z.string().min(1).optional().refine((value) => {
    if (!value) return true;
    try {
      const parsed = new URL(value);
      return parsed.protocol === "postgres:" || parsed.protocol === "postgresql:";
    } catch {
      return false;
    }
  }),
  REDIS_PORT: optionalInteger(1, 65_535),
  REDIS_URL: optionalUrl,
  FRONTEND_URL: optionalUrl,
  BACKEND_URL: optionalUrl,
  ALLOWED_ORIGINS: z.string().optional().refine((value) => {
    if (!value?.trim()) return true;
    return value.split(",").every((entry) => {
      try {
        const parsed = new URL(entry.trim());
        return parsed.origin === entry.trim().replace(/\/$/, "");
      } catch {
        return false;
      }
    });
  }),
  RETENTION_SOURCE_DAYS: optionalInteger(0, 3_650),
  RETENTION_RENDER_DAYS: optionalInteger(0, 3_650),
  RETENTION_AUDIT_DAYS: optionalInteger(0, 3_650),
  WORKER_CLASSES: z.string().optional().refine((value) => {
    if (!value?.trim()) return true;
    const allowed = new Set(["network", "compute", "render", "package", "maintenance", "all", "none"]);
    const parts = value.split(",").map((part) => part.trim().toLowerCase()).filter(Boolean);
    return parts.length > 0 &&
      parts.every((part) => allowed.has(part)) &&
      !(parts.includes("none") && parts.length > 1);
  }),
  JWT_SECRET: z.string().optional(),
  BETTER_AUTH_SECRET: z.string().optional(),
  CLIP_SIGNING_SECRET: z.string().optional(),
  TOKEN_ENCRYPTION_KEY: z.string().optional(),
  METRICS_TOKEN: z.string().optional(),
  STORAGE_DRIVER: z.enum(["local", "minio"]).optional(),
  MINIO_ENDPOINT: z.string().optional(),
  MINIO_ACCESS_KEY: z.string().optional(),
  MINIO_SECRET_KEY: z.string().optional(),
  REDIS_PASSWORD: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_PRO_MONTHLY_PRICE_ID: z.string().optional(),
  STRIPE_PRO_YEARLY_PRICE_ID: z.string().optional(),
  STRIPE_TEAM_MONTHLY_PRICE_ID: z.string().optional(),
  STRIPE_TEAM_YEARLY_PRICE_ID: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
}).passthrough().superRefine((value, context) => {
  if (value.NODE_ENV !== "production") return;
  const issue = (field: string, message: string) => {
    context.addIssue({ code: z.ZodIssueCode.custom, path: [field], message });
  };
  const strongSecret = (secret: string | undefined, minLength = 32) =>
    typeof secret === "string" &&
    secret.length >= minLength &&
    !/change[-_ ]?in[-_ ]?production|spikeclips-dev|development-secret/i.test(secret);

  if (!value.DATABASE_URL) issue("DATABASE_URL", "is required in production");
  if (!value.BETTER_AUTH_SECRET && !strongSecret(value.JWT_SECRET)) {
    issue("JWT_SECRET", "or BETTER_AUTH_SECRET must be a strong production secret");
  }
  if (value.BETTER_AUTH_SECRET && !strongSecret(value.BETTER_AUTH_SECRET)) {
    issue("BETTER_AUTH_SECRET", "must be a strong production secret");
  }
  if (!strongSecret(value.CLIP_SIGNING_SECRET)) issue("CLIP_SIGNING_SECRET", "must be a strong production secret");
  if (!value.TOKEN_ENCRYPTION_KEY || !/^[a-fA-F0-9]{64}$/.test(value.TOKEN_ENCRYPTION_KEY)) {
    issue("TOKEN_ENCRYPTION_KEY", "must be a 32-byte hexadecimal key");
  }
  if (!strongSecret(value.METRICS_TOKEN)) issue("METRICS_TOKEN", "must be a strong production secret");
  if (value.STORAGE_DRIVER !== "minio") issue("STORAGE_DRIVER", "must select durable MinIO storage in production");
  if (!value.MINIO_ENDPOINT) issue("MINIO_ENDPOINT", "is required for production storage");
  if (!value.MINIO_ACCESS_KEY || value.MINIO_ACCESS_KEY === "minioadmin") {
    issue("MINIO_ACCESS_KEY", "must be configured and non-default");
  }
  if (!value.MINIO_SECRET_KEY || value.MINIO_SECRET_KEY.length < 24 || value.MINIO_SECRET_KEY === "minioadmin") {
    issue("MINIO_SECRET_KEY", "must be a strong non-default credential");
  }
  if (!value.REDIS_PASSWORD || value.REDIS_PASSWORD.length < 16) {
    issue("REDIS_PASSWORD", "must be configured with at least 16 characters");
  }
  for (const field of ["FRONTEND_URL", "BACKEND_URL"] as const) {
    const candidate = value[field];
    if (!candidate || !candidate.startsWith("https://")) issue(field, "must be an HTTPS URL in production");
  }
  if (value.ALLOWED_ORIGINS?.split(",").some((origin) => !origin.trim().startsWith("https://"))) {
    issue("ALLOWED_ORIGINS", "must contain HTTPS origins only in production");
  }
  if (value.STRIPE_SECRET_KEY) {
    if (!value.STRIPE_WEBHOOK_SECRET) issue("STRIPE_WEBHOOK_SECRET", "is required when Stripe is enabled");
    const priceFields = [
      "STRIPE_PRO_MONTHLY_PRICE_ID",
      "STRIPE_PRO_YEARLY_PRICE_ID",
      "STRIPE_TEAM_MONTHLY_PRICE_ID",
      "STRIPE_TEAM_YEARLY_PRICE_ID",
    ] as const;
    for (const field of priceFields) {
      const price = value[field];
      if (!price || !/^price_[A-Za-z0-9]+$/.test(price) || /^price_(pro|team)_(monthly|yearly)$/.test(price)) {
        issue(field, "must be a real configured Stripe Price ID");
      }
    }
  }
  if (value.GOOGLE_CLIENT_ID && !value.GOOGLE_CLIENT_SECRET) {
    issue("GOOGLE_CLIENT_SECRET", "is required when Google OAuth is enabled");
  }
});

export type RuntimeEnvironment = z.infer<typeof runtimeEnvironmentSchema>;

/**
 * Validate environment variables after dotenv files have been loaded by
 * Nest ConfigModule. Error output deliberately contains field names only:
 * never echo credentials, connection strings, or secret values.
 */
export function validateRuntimeEnvironment(
  environment: Record<string, unknown>,
): Record<string, unknown> {
  const result = runtimeEnvironmentSchema.safeParse(environment);
  if (result.success) return result.data;

  const details = [...new Set(result.error.issues.map((issue) => String(issue.path[0] ?? "environment")))];
  throw new Error(`Invalid runtime configuration: ${details.join(", ")}`);
}
