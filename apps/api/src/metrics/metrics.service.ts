/**
 * C5 (audit S-5) — Prometheus metrics registry for the API process.
 *
 * Three metric families, all on a PRIVATE registry (multiple Nest app
 * instances in one test process must never collide on metric names):
 *
 * - RED per route: `spikeclip_http_requests_total{method,route,status}` and
 *   `spikeclip_http_request_duration_seconds{method,route}` — the route label
 *   is the Express route TEMPLATE (`/api/projects/:projectId`), never the raw
 *   URL, so cardinality stays bounded (user IDs never become labels).
 * - USE for saturation: `spikeclip_queue_jobs{queue,state}` — BullMQ depths
 *   refreshed on every scrape from `QueueService.getAllJobCounts()` (fail-soft:
 *   a Redis blip keeps the previous gauge values and the scrape still renders).
 * - `spikeclip_build_info{version}` + prom-client default process/Node
 *   metrics (heap, GC, event loop lag).
 *
 * The scrape endpoint (`/api/metrics`, MetricsController) is gated by
 * `METRICS_TOKEN` and fail-closed in production — see metrics-access.ts.
 */
import { Injectable, Logger } from "@nestjs/common";
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from "prom-client";
import { QUEUE_SERVICE } from "../domain/services/queue";
import { Inject } from "@nestjs/common";
import { PrismaService } from "../infrastructure/database/prisma.service";
import type { QueueService } from "../domain/services/queue";

/** Latency buckets: sub-100 ms API calls up to slow render-triggered reads. */
export const HTTP_DURATION_BUCKETS = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

type QueueCounts = { waiting: number; active: number; completed: number; failed: number };

@Injectable()
export class MetricsService {
  private readonly logger = new Logger(MetricsService.name);
  private readonly register = new Registry();
  private readonly httpRequests: Counter<"method" | "route" | "status">;
  private readonly httpDuration: Histogram<"method" | "route">;
  private readonly queueJobs: Gauge<"queue" | "state">;
  private readonly outboxEvents: Gauge<"status">;
  private readonly outboxOldestPendingAge: Gauge;

  constructor(
    @Inject(QUEUE_SERVICE) private readonly queueService: QueueService,
    private readonly prisma: PrismaService,
  ) {
    collectDefaultMetrics({ register: this.register });

    this.httpRequests = new Counter({
      name: "spikeclip_http_requests_total",
      help: "Total HTTP requests handled, by method, route template and status code.",
      labelNames: ["method", "route", "status"],
      registers: [this.register],
    });
    this.httpDuration = new Histogram({
      name: "spikeclip_http_request_duration_seconds",
      help: "HTTP request duration in seconds, by method and route template.",
      labelNames: ["method", "route"],
      buckets: HTTP_DURATION_BUCKETS,
      registers: [this.register],
    });
    this.queueJobs = new Gauge({
      name: "spikeclip_queue_jobs",
      help: "BullMQ job counts per queue and state, sampled at scrape time.",
      labelNames: ["queue", "state"],
      registers: [this.register],
    });
    this.outboxEvents = new Gauge({
      name: "spikeclip_outbox_events",
      help: "Durable outbox event count by lifecycle status.",
      labelNames: ["status"],
      registers: [this.register],
    });
    this.outboxOldestPendingAge = new Gauge({
      name: "spikeclip_outbox_oldest_pending_age_seconds",
      help: "Age of the oldest pending outbox event in seconds.",
      registers: [this.register],
    });
    const buildInfo = new Gauge({
      name: "spikeclip_build_info",
      help: "Static build information; always 1.",
      labelNames: ["version"],
      registers: [this.register],
    });
    buildInfo.set({ version: process.env.APP_VERSION || "dev" }, 1);
  }

  /** Called by the metrics middleware once per finished response. */
  recordHttp(method: string, route: string, status: number, durationSeconds: number): void {
    this.httpRequests.inc({ method, route, status: String(status) });
    this.httpDuration.observe({ method, route }, durationSeconds);
  }

  private async refreshQueueGauges(): Promise<void> {
    try {
      const counts = await this.queueService.getAllJobCounts();
      for (const [queue, states] of Object.entries(counts)) {
        for (const [state, value] of Object.entries(states as QueueCounts)) {
          this.queueJobs.set({ queue, state }, value);
        }
      }
    } catch (err) {
      // Fail soft: Redis being down must not blank out process/HTTP metrics.
      this.logger.warn(`queue gauge refresh failed, keeping last values: ${err}`);
    }
  }

  private async refreshOutboxGauges(): Promise<void> {
    try {
      const [groups, oldest] = await Promise.all([
        this.prisma.outboxEvent.groupBy({ by: ["status"], _count: { _all: true } }),
        this.prisma.outboxEvent.findFirst({
          where: { status: "pending", availableAt: { lte: new Date() } },
          orderBy: { createdAt: "asc" },
          select: { createdAt: true },
        }),
      ]);
      this.outboxEvents.reset();
      for (const group of groups) this.outboxEvents.set({ status: group.status }, group._count._all);
      this.outboxOldestPendingAge.set(oldest === null ? 0 : Math.max(0, (Date.now() - oldest.createdAt.getTime()) / 1000));
    } catch (err) {
      this.logger.warn("outbox gauge refresh failed, keeping last values: " + err);
    }
  }

  /** Refresh scrape-time gauges, then render the exposition text. */
  async render(): Promise<{ contentType: string; body: string }> {
    await Promise.all([this.refreshQueueGauges(), this.refreshOutboxGauges()]);
    return { contentType: this.register.contentType, body: await this.register.metrics() };
  }
}
