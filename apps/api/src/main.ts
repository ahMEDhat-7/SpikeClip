import { NestFactory } from "@nestjs/core";
import { Logger, ValidationPipe } from "@nestjs/common";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import cookieParser = require("cookie-parser");
import helmet from "helmet";
import { toNodeHandler } from "better-auth/node";
import { AppModule } from "./app.module";
import { auth, closeBetterAuthPrisma } from "./infrastructure/auth/better-auth.config";
import { GlobalExceptionFilter } from "./presentation/filters/exception.filter";
import { v1BodyCapMiddleware } from "./presentation/v1/v1-body-cap.middleware";
import { uploadCapMiddleware } from "./presentation/upload-cap.middleware";
import { createMetricsMiddleware } from "./metrics/metrics.middleware";
import { MetricsService } from "./metrics/metrics.service";
import { LoggingInterceptor } from "./presentation/interceptors/logging.interceptor";
import { SentryModule } from "./infrastructure/sentry/sentry.module";
import { startWorkers, stopWorkers } from "./infrastructure/workers";
import { PrismaService } from "./infrastructure/database/prisma.service";
import { AuthService } from "./infrastructure/auth/auth.service";
import { FFMPEG_SERVICE } from "./infrastructure/external/external.module";

const logger = new Logger("Bootstrap");
let appClosing: Promise<void> | null = null;

async function shutdown(signal: string): Promise<void> {
  if (appClosing) return appClosing;
  appClosing = (async () => {
    logger.log(`${signal} received; draining application`);
    try {
      // Stop accepting/starting background work before Nest closes managed
      // providers (Prisma, Redis, queues). app.close() runs lifecycle hooks.
      await stopWorkers();
      const app = globalApp;
      if (app) await app.close();
    } catch (error) {
      logger.error("Graceful shutdown failed", error instanceof Error ? error.stack : String(error));
      process.exitCode = 1;
    } finally {
      await closeBetterAuthPrisma().catch((error: unknown) => {
        logger.error("Better Auth Prisma shutdown failed", error instanceof Error ? error.stack : String(error));
        process.exitCode = 1;
      });
    }
  })();
  return appClosing;
}

let globalApp: Awaited<ReturnType<typeof NestFactory.create>> | null = null;

async function bootstrap(): Promise<void> {
  if (process.env.SENTRY_DSN) {
    await SentryModule.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.NODE_ENV || "development",
      tracesSampleRate: process.env.NODE_ENV === "production" ? 0.2 : 1.0,
    });
  }

  const app = await NestFactory.create(AppModule, { rawBody: true });
  globalApp = app;

  app.setGlobalPrefix("api");
  app.use(cookieParser());
  app.use(helmet());
  app.use(v1BodyCapMiddleware);
  app.use(uploadCapMiddleware);
  app.use(createMetricsMiddleware(() => app.get(MetricsService)));
  // Better Auth consumes the raw body and must be mounted before Nest parsers.
  app.use("/api/auth", toNodeHandler(auth));

  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalInterceptors(new LoggingInterceptor());

  const allowedOrigins = (process.env.ALLOWED_ORIGINS || "http://localhost:3000")
    .split(",")
    .map((origin) => origin.trim());

  app.enableCors({
    origin: allowedOrigins,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true,
    maxAge: 86400,
  });

  const config = new DocumentBuilder()
    .setTitle("SpikeClip API")
    .setDescription(
      "YouTube heatmap-driven clip extraction API. " +
        "Analyze viewer engagement data to find the most-replayed moments in videos.",
    )
    .setVersion("0.1.0")
    .addTag("Health", "API health checks")
    .addTag("Auth", "User authentication and registration")
    .addTag("Jobs", "Video analysis jobs — create, process, export clips")
    .addTag("Clips", "Clip download and management")
    .addTag("Music", "Background music upload and management")
    .build();

  const document = SwaggerModule.createDocument(app, config);
  if (process.env.NODE_ENV?.toLowerCase() !== "production") {
    SwaggerModule.setup("api/docs", app, document);
  }

  const port = Number(process.env.PORT || 3001);
  const host = process.env.NODE_ENV === "production" ? "127.0.0.1" : "0.0.0.0";
  await app.listen(port, host);
  logger.log(`API listening on ${host}:${port}`);

  try {
    const prisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    const storage = app.get("STORAGE_SERVICE");
    const ffmpeg = app.get(FFMPEG_SERVICE);
    // API processes are worker-free by default. Set WORKER_CLASSES explicitly
    // only for the legacy combined deployment; dedicated worker processes use
    // the worker entrypoint and default to all configured classes.
    process.env.WORKER_CLASSES ??= "none";
    await startWorkers(prisma, authService, storage, ffmpeg);
  } catch (error) {
    logger.error("Worker startup failed", error instanceof Error ? error.stack : String(error));
    throw error;
  }
}

process.on("unhandledRejection", (reason) => {
  logger.error("Unhandled promise rejection", reason instanceof Error ? reason.stack : String(reason));
  void shutdown("unhandledRejection").finally(() => {
    process.exitCode = 1;
  });
});

process.on("uncaughtException", (error) => {
  logger.error("Uncaught exception", error.stack);
  void shutdown("uncaughtException").finally(() => {
    process.exit(1);
  });
});

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

void bootstrap().catch((error: unknown) => {
  logger.error("API bootstrap failed", error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
  void shutdown("bootstrap failure");
});
