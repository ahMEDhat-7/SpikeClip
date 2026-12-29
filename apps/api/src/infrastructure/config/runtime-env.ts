import { z } from "zod";

const optionalUrl = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().url().optional(),
);

const optionalInteger = (min: number, max: number) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().regex(/^\\d+$/).optional().refine(
      (value) => value === undefined || (Number(value) >= min && Number(value) <= max),
    ),
  );

const runtimeEnvironmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).optional(),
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
        return parsed.origin === entry.trim().replace(/\\/$/, "");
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
    const allowed = new Set(["network", "compute", "render", "package", "all", "none"]);
    const parts = value.split(",").map((part) => part.trim().toLowerCase()).filter(Boolean);
    return parts.length > 0 &&
      parts.every((part) => allowed.has(part)) &&
      !(parts.includes("none") && parts.length > 1);
  }),
}).passthrough();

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
