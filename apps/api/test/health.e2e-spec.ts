import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { AppModule } from "../src/app.module";

describe("Health Check (e2e)", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix("api");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.listen(0);
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/health/live returns 200 without dependency details", () => {
    return request(app.getHttpServer())
      .get("/api/health/live")
      .expect(200)
      .expect((res) => {
        expect(res.body).toHaveProperty("status", "ok");
        expect(res.body).not.toHaveProperty("checks");
      });
  });


  it("GET /api/health/ready returns 200 when required dependencies are available", () => {
    return request(app.getHttpServer())
      .get("/api/health/ready")
      .expect(200)
      .expect((res) => {
        expect(res.body).toHaveProperty("status", "ok");
        expect(res.body).not.toHaveProperty("checks");
        expect(res.body).not.toHaveProperty("queueCounts");
      });
  });

  // C5 (audit S-5): the Prometheus scrape endpoint ships with the app.
  it("GET /api/metrics returns Prometheus exposition text (C5)", async () => {
    const res = await request(app.getHttpServer()).get("/api/metrics").expect(200);

    expect(res.headers["content-type"]).toContain("text/plain");
    expect(res.text).toContain("spikeclip_build_info");
    expect(res.text).toContain("nodejs_");
    expect(res.text).toContain("spikeclip_queue_jobs");
  });

  // The gate is fail-closed: token configured → bearer required.
  it("GET /api/metrics enforces the METRICS_TOKEN bearer when configured (C5)", async () => {
    process.env.METRICS_TOKEN = "e2e-metrics-token";
    try {
      await request(app.getHttpServer()).get("/api/metrics").expect(401);
      await request(app.getHttpServer())
        .get("/api/metrics")
        .set("Authorization", "Bearer wrong")
        .expect(401);
      await request(app.getHttpServer())
        .get("/api/metrics")
        .set("Authorization", "Bearer e2e-metrics-token")
        .expect(200);
    } finally {
      delete process.env.METRICS_TOKEN;
    }
  });

  // C7 (audit S-8, found by scripts/bench-api.sh): the throttler's default
  // tier is 100 req/min per route. A leaked stricter tier used to cap EVERY
  // route at 20/min because both forRoot entries applied to all routes, while
  // no entry was named "default" — so every @Throttle/@SkipThrottle override
  // was inert. 25 rapid requests to one route must all succeed.
  it("rate-limits a normal route at the default 100/min tier, not a leaked 20/min (C7)", async () => {
    for (let i = 0; i < 25; i++) {
      await request(app.getHttpServer()).get("/api/health/live").expect(200);
    }
  });
});
