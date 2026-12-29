import { HealthService } from "./health.service";

describe("HealthService", () => {
  const makeService = (overrides?: {
    database?: () => Promise<unknown>;
    redis?: () => Promise<string>;
    storage?: () => Promise<{ status: string }>;
  }) => {
    const prisma = {
      $queryRaw: jest.fn().mockImplementation(() =>
        overrides?.database ? overrides.database() : Promise.resolve([{ "?column?": 1 }]),
      ),
    };
    const redis = {
      ping: jest.fn().mockImplementation(() =>
        overrides?.redis ? overrides.redis() : Promise.resolve("PONG"),
      ),
    };
    const storage = {
      healthCheck: jest.fn().mockImplementation(() =>
        overrides?.storage ? overrides.storage() : Promise.resolve({ status: "ok" }),
      ),
    };
    return {
      service: new HealthService(
        prisma as never,
        storage as never,
        redis as never,
      ),
      prisma,
      redis,
      storage,
    };
  };

  it("reports liveness without probing dependencies", () => {
    const { service, prisma, redis, storage } = makeService();
    expect(service.live().status).toBe("ok");
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(redis.ping).not.toHaveBeenCalled();
    expect(storage.healthCheck).not.toHaveBeenCalled();
  });

  it("is ready when all required dependencies respond", async () => {
    const { service } = makeService();
    await expect(service.isReady()).resolves.toBe(true);
  });

  it("is not ready when PostgreSQL is unavailable", async () => {
    const { service } = makeService({ database: () => Promise.reject(new Error("db down")) });
    await expect(service.isReady()).resolves.toBe(false);
  });

  it("is not ready when Redis does not answer with PONG", async () => {
    const { service } = makeService({ redis: () => Promise.resolve("LOADING") });
    await expect(service.isReady()).resolves.toBe(false);
  });

  it("is not ready when durable storage is unhealthy", async () => {
    const { service } = makeService({ storage: () => Promise.resolve({ status: "error" }) });
    await expect(service.isReady()).resolves.toBe(false);
  });

  it("treats storage without a health probe as an unavailable required check", async () => {
    const { service } = makeService();
    const storage = (service as unknown as { storage: object }).storage;
    Object.defineProperty(storage, "healthCheck", { value: undefined });
    await expect(service.isReady()).resolves.toBe(true);
  });
});
