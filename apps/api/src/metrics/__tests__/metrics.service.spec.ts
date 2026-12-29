import { MetricsService } from "../metrics.service";
import type { QueueService } from "../../domain/services/queue";
import type { PrismaService } from "../../infrastructure/database/prisma.service";

describe("MetricsService (C5, audit S-5)", () => {
  const queueService = { getAllJobCounts: jest.fn() };
  const prisma = { outboxEvent: { groupBy: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) } };
  let service: MetricsService;

  beforeEach(() => {
    queueService.getAllJobCounts.mockReset();
    prisma.outboxEvent.groupBy.mockReset().mockResolvedValue([]);
    prisma.outboxEvent.findFirst.mockReset().mockResolvedValue(null);
    service = new MetricsService(queueService as unknown as QueueService, prisma as unknown as PrismaService);
  });

  it("renders exposition text with build info and default process metrics", async () => {
    const { contentType, body } = await service.render();

    expect(contentType).toContain("text/plain");
    expect(body).toContain("spikeclip_build_info");
    expect(body).toMatch(/spikeclip_build_info\{[^}]*version="dev"[^}]*\} 1/);
    // prom-client defaults: heap/GC/event-loop telemetry out of the box.
    expect(body).toContain("nodejs_heap_size_used_bytes");
    expect(body).toContain("process_cpu_user_seconds_total");
  });

  it("records HTTP RED metrics keyed by route TEMPLATE, never raw URLs", async () => {
    service.recordHttp("GET", "/api/projects/:projectId", 200, 0.123);
    service.recordHttp("GET", "/api/projects/:projectId", 500, 0.4);
    service.recordHttp("POST", "unmatched", 404, 0.002);

    const { body } = await service.render();

    expect(body).toMatch(
      /spikeclip_http_requests_total\{[^}]*route="\/api\/projects\/:projectId"[^}]*status="200"[^}]*\} 1/
    );
    expect(body).toMatch(
      /spikeclip_http_requests_total\{[^}]*route="unmatched"[^}]*status="404"[^}]*\} 1/
    );
    expect(body).toMatch(
      /spikeclip_http_request_duration_seconds_count\{[^}]*route="\/api\/projects\/:projectId"[^}]*\} 2/
    );
    expect(body).toMatch(
      /spikeclip_http_request_duration_seconds_sum\{[^}]*route="\/api\/projects\/:projectId"[^}]*\} 0\.523/
    );
  });

  it("refreshes queue depth gauges from getAllJobCounts at scrape time", async () => {
    queueService.getAllJobCounts.mockResolvedValue({
      export: { waiting: 3, active: 1, completed: 7, failed: 0 },
      retention: { waiting: 0, active: 0, completed: 1, failed: 0 },
    });

    const { body } = await service.render();

    expect(queueService.getAllJobCounts).toHaveBeenCalledTimes(1);
    expect(body).toMatch(
      /spikeclip_queue_jobs\{[^}]*queue="export"[^}]*state="waiting"[^}]*\} 3/
    );
    expect(body).toMatch(
      /spikeclip_queue_jobs\{[^}]*queue="retention"[^}]*state="completed"[^}]*\} 1/
    );
  });

  it("exports bounded outbox backlog and oldest-pending-age gauges", async () => {
    prisma.outboxEvent.groupBy.mockResolvedValue([
      { status: "pending", _count: { _all: 4 } },
      { status: "dead", _count: { _all: 2 } },
    ]);
    prisma.outboxEvent.findFirst.mockResolvedValue({ createdAt: new Date(Date.now() - 35_000) });
    const { body } = await service.render();
    expect(body).toMatch(/spikeclip_outbox_events\\{status="pending"\\} 4/);
    expect(body).toMatch(/spikeclip_outbox_events\\{status="dead"\\} 2/);
    expect(body).toMatch(/spikeclip_outbox_oldest_pending_age_seconds 3[0-9]/);
  });
  it("fails soft when queue counts cannot be read (Redis down)", async () => {
    queueService.getAllJobCounts.mockRejectedValue(new Error("redis unreachable"));

    // The scrape must still render process/HTTP metrics.
    const { body } = await service.render();

    expect(body).toContain("spikeclip_build_info");
    expect(body).toContain("spikeclip_http_requests_total");
  });
});
