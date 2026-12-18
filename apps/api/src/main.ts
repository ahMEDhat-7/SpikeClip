import { NestFactory } from "@nestjs/core";
import { Logger, ValidationPipe } from "@nestjs/common";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import cookieParser = require("cookie-parser");
import helmet from "helmet";
import { toNodeHandler } from "better-auth/node";
import { AppModule } from "./app.module";
import { auth } from "./infrastructure/auth/better-auth.config";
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
import { YtdlpService } from "./infrastructure/external/ytdlp.service";

const logger = new Logger("Bootstrap");

async function bootstrap() {
  if (process.env.SENTRY_DSN) {
    await SentryModule.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.NODE_ENV || "development",
      tracesSampleRate: process.env.NODE_ENV === "production" ? 0.2 : 1.0,
    });
  }

  const app = await NestFactory.create(AppModule, { rawBody: true });

  app.setGlobalPrefix("api");
  app.use(cookieParser());
  app.use(helmet());
  // M1-10: v1-only 1 MiB body cap, registered BEFORE Nest's JSON parser so
  // oversized v1 bodies are rejected with 413 before parsing.
  app.use(v1BodyCapMiddleware);
  // C3: platform-wide 2 GiB upload ceiling (PRD §16), also before body
  // parsing so an oversized upload costs zero buffering.
  app.use(uploadCapMiddleware);
  // C5: HTTP RED metrics for every response (Nest routes, Better Auth,
  // Express 404s). Observation only; the service is resolved lazily because
  // providers instantiate during app.init(), which listen() triggers later.
  app.use(createMetricsMiddleware(() => app.get(MetricsService)));

  // Better Auth owns /api/auth/* (sign-up, sign-in, sign-out, session, Google).
  // It reads the RAW request body itself, so this MUST be registered before
  // Nest's JSON/urlencoded parsers. Those are added inside app.init() (which
  // app.listen() triggers), i.e. strictly after every app.use() below runs, so
  // this placement is what guarantees the ordering. Mounting with app.use (not
  // app.all) keeps Express' req.baseUrl, which better-call reconstructs back
  // into the full "/api/auth/..." path Better Auth routes on.
  app.use("/api/auth", toNodeHandler(auth));

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    })
  );

  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalInterceptors(new LoggingInterceptor());

  const allowedOrigins = (process.env.ALLOWED_ORIGINS || "http://localhost:3000")
    .split(",")
    .map((o) => o.trim());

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
        "Analyze viewer engagement data to find the most-replayed moments in videos."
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

  const port = process.env.PORT || 3001;
  const host = process.env.NODE_ENV === "production" ? "127.0.0.1" : "0.0.0.0";
  await app.listen(port, host);
  logger.log(`API running on http://${host}:${port}`);
  if (process.env.NODE_ENV?.toLowerCase() !== "production") {
    logger.log(`Swagger docs at http://localhost:${port}/api/docs`);
  }

  try {
    const prisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    const storage = app.get("STORAGE_SERVICE");
    const ffmpeg = app.get(FFMPEG_SERVICE);
    const ytdlp = app.get(YtdlpService);
    startWorkers(prisma, authService, storage, ffmpeg, ytdlp);
  } catch (err) {
    // Covers Redis unavailability AND an invalid WORKER_CLASSES selection
    // (parseWorkerClasses throws with a message naming the bad token).
    logger.warn(`Workers not started: ${err instanceof Error ? err.message : err}`);
  }
}

process.on("unhandledRejection", (reason, promise) => {
  logger.error(`Unhandled Rejection at: ${promise}, reason: ${reason}`);
});

process.on("uncaughtException", (err) => {
  logger.error(`Uncaught Exception: ${err.message}`, err.stack);
  process.exit(1);
});

process.on("SIGTERM", async () => {
  logger.log("SIGTERM received, shutting down gracefully...");
  await stopWorkers();
  process.exit(0);
});

process.on("SIGINT", async () => {
  logger.log("SIGINT received, shutting down gracefully...");
  await stopWorkers();
  process.exit(0);
});

bootstrap();
