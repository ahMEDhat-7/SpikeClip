import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { startWorkers, stopWorkers } from "./infrastructure/workers";
import { PrismaService } from "./infrastructure/database/prisma.service";
import { AuthService } from "./infrastructure/auth/auth.service";
import { closeBetterAuthPrisma } from "./infrastructure/auth/better-auth.config";
import { FFMPEG_SERVICE } from "./infrastructure/external/external.module";

const logger = new Logger("WorkerBootstrap");
let app: Awaited<ReturnType<typeof NestFactory.createApplicationContext>> | null = null;
let closing: Promise<void> | null = null;

async function shutdown(signal: string): Promise<void> {
  if (closing) return closing;
  closing = (async () => {
    logger.log(signal + " received; draining worker process");
    try {
      await stopWorkers();
      if (app) await app.close();
    } catch (error) {
      logger.error("Worker shutdown failed", error instanceof Error ? error.stack : String(error));
      process.exitCode = 1;
    } finally {
      await closeBetterAuthPrisma().catch((error: unknown) => {
        logger.error("Better Auth Prisma shutdown failed", error instanceof Error ? error.stack : String(error));
        process.exitCode = 1;
      });
    }
  })();
  return closing;
}

async function bootstrap(): Promise<void> {
  // Worker-only deployments default to all classes; narrow this by resource profile.
  process.env.WORKER_CLASSES ??= "all";
  app = await NestFactory.createApplicationContext(AppModule);
  const prisma = app.get(PrismaService);
  const authService = app.get(AuthService);
  const storage = app.get("STORAGE_SERVICE");
  const ffmpeg = app.get(FFMPEG_SERVICE);
  const ready = await startWorkers(prisma, authService, storage, ffmpeg);
  if (ready) {
    logger.log("Worker process ready (classes: " + process.env.WORKER_CLASSES + ")");
  } else {
    throw new Error("Worker classes failed to become ready; let the process supervisor retry startup");
  }
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => {
  logger.error("Unhandled worker promise rejection", reason instanceof Error ? reason.stack : String(reason));
  void shutdown("unhandledRejection").finally(() => { process.exitCode = 1; });
});
process.on("uncaughtException", (error) => {
  logger.error("Uncaught worker exception", error.stack);
  void shutdown("uncaughtException").finally(() => { process.exit(1); });
});

void bootstrap().catch((error: unknown) => {
  logger.error("Worker bootstrap failed", error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
  void shutdown("bootstrap failure");
});
