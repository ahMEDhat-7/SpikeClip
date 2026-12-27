import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import Redis from "ioredis";

@Injectable()
export class RedisService {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis | null;

  constructor(private readonly config: ConfigService) {
    const redisUrl = this.config.get<string>("REDIS_URL");
    const redisHost = this.config.get<string>("REDIS_HOST");
    const redisPort = this.config.get<number>("REDIS_PORT");
    const redisPassword = this.config.get<string>("REDIS_PASSWORD");

    if (redisUrl) {
      this.client = new Redis(redisUrl, {
        family: 4,
        maxRetriesPerRequest: 3,
        retryStrategy(times) {
          const delay = Math.min(times * 50, 2000);
          return delay;
        },
      });
    } else if (redisHost && redisPort) {
      this.client = new Redis({
        host: redisHost,
        port: redisPort,
        password: redisPassword || undefined,
        family: 4,
        maxRetriesPerRequest: 3,
        retryStrategy(times) {
          const delay = Math.min(times * 50, 2000);
          return delay;
        },
      });
      this.client.on("error", (err) => {
        this.logger.warn(`Redis connection error: ${err.message}`);
      });
      this.client.on("connect", () => {
        this.logger.log("Redis connected");
      });
    } else {
      this.logger.warn("No REDIS_URL configured, caching disabled");
      this.client = null;
    }
  }

  /**
   * Atomically reserve a shared daily budget. Lua keeps the limit check and
   * increment in one Redis operation, so concurrent API/worker replicas cannot
   * overspend the same Google Cloud project quota.
   */
  async reserveCounter(key: string, amount: number, limit: number, ttlSeconds: number): Promise<{ allowed: boolean; used: number }> {
    if (!this.client) throw new Error("Redis is required for shared quota accounting but is not configured");
    const script = [
      "local current = tonumber(redis.call('GET', KEYS[1]) or '0')",
      "local amount = tonumber(ARGV[1])",
      "local limit = tonumber(ARGV[2])",
      "if current + amount > limit then return {0, current} end",
      "local used = redis.call('INCRBY', KEYS[1], amount)",
      "if used == amount then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3])) end",
      "return {1, used}",
    ].join("\\n");
    const result = await this.client.eval(script, 1, key, String(amount), String(limit), String(ttlSeconds)) as [number, number];
    return { allowed: Number(result[0]) === 1, used: Number(result[1]) };
  }

  async getCounter(key: string): Promise<number> {
    if (!this.client) throw new Error("Redis is required for shared quota accounting but is not configured");
    return Number(await this.client.get(key) ?? 0);
  }

  async get(key: string): Promise<string | null> {
    if (!this.client) return null;
    try {
      return await this.client.get(key);
    } catch {
      return null;
    }
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (!this.client) return;
    try {
      if (ttlSeconds) {
        await this.client.setex(key, ttlSeconds, value);
      } else {
        await this.client.set(key, value);
      }
    } catch (err) {
      this.logger.warn(`Redis set error: ${err}`);
    }
  }

  async del(key: string): Promise<void> {
    if (!this.client) return;
    try {
      await this.client.del(key);
    } catch {
      // ignore
    }
  }

  async ping(): Promise<string> {
    if (!this.client) throw new Error("Redis not configured");
    return this.client.ping();
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      await this.client.quit();
    }
  }
}
