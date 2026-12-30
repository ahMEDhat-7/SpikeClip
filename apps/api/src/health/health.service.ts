import { Injectable, Logger, Inject } from "@nestjs/common";
import { PrismaService } from "../infrastructure/database/prisma.service";
import { STORAGE_SERVICE, StorageService } from "../infrastructure/storage/storage.interface";
import { RedisService } from "../infrastructure/redis/redis.service";

const PROBE_TIMEOUT_MS = 2_000;

async function withinTimeout<T>(probe: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      probe,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Health probe timed out")), PROBE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
    private readonly redis: RedisService,
  ) {}

  live() {
    return { status: "ok", timestamp: new Date().toISOString(), uptime: process.uptime() };
  }

  async isReady(): Promise<boolean> {
    const probes: Promise<unknown>[] = [
      withinTimeout(this.prisma.$queryRaw`SELECT 1`),
      withinTimeout(this.redis.ping().then((value) => {
        if (value !== "PONG") throw new Error("Redis ping failed");
        return value;
      })),
    ];

    if (typeof this.storage.healthCheck !== "function") {
      this.logger.warn("Readiness probe failed (storage adapter has no health check)");
      return false;
    }
    probes.push(withinTimeout(this.storage.healthCheck().then((result) => {
      if (result.status !== "ok") throw new Error("Storage probe failed");
      return result.status;
    })));

    const results = await Promise.allSettled(probes);
    const ready = results.every((result) => result.status === "fulfilled");
    if (!ready) {
      const failed = results.filter((result) => result.status === "rejected").length;
      this.logger.warn(`Readiness probe failed (${failed} required dependency checks)`);
    }
    return ready;
  }

  /** Backwards-compatible liveness response; use /health/ready for routing. */
  check() {
    return this.live();
  }
}
