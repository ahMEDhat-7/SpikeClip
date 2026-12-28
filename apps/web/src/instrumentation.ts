import * as Sentry from "@sentry/nextjs";

const sentryOptions = {
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN || "",
  enabled:
    process.env.NODE_ENV === "production" && Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN),
  tracesSampleRate: 0.2,
};

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs" || process.env.NEXT_RUNTIME === "edge") {
    Sentry.init(sentryOptions);
  }
}

export const onRequestError = Sentry.captureRequestError;
