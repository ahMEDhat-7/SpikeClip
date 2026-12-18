import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { AppModule } from "../src/app.module";

describe("Jobs (e2e)", () => {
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

  describe("POST /api/jobs", () => {
    it("rejects job creation without auth", () => {
      return request(app.getHttpServer())
        .post("/api/jobs")
        .send({ url: "https://youtube.com/watch?v=test" })
        .expect(401);
    });

    it("rejects job creation with invalid token", () => {
      return request(app.getHttpServer())
        .post("/api/jobs")
        .set("Authorization", "Bearer fake-token")
        .send({ url: "https://youtube.com/watch?v=test" })
        .expect(401);
    });
  });

  describe("GET /api/jobs/:id", () => {
    it("rejects unauthenticated request", () => {
      return request(app.getHttpServer())
        .get("/api/jobs/nonexistent-id")
        .expect(401);
    });
  });

  describe("GET /api/jobs/:id/clips", () => {
    it("returns 401 without auth", () => {
      return request(app.getHttpServer())
        .get("/api/jobs/nonexistent-id/clips")
        .expect(401);
    });
  });

  // C7 (audit S-8): @Throttle({ default: … }) overrides actually bind now —
  // the forRoot entry is named "default", matching the decorator. Export is
  // capped at 10 req/min: the first 10 requests pass the guard (401 from the
  // auth guard behind it), the 11th is rejected by the throttler itself.
  // Under the old config (no "default" entry) these overrides were inert.
  describe("POST /api/jobs/:id/export throttle override (C7)", () => {
    it("rejects the 11th request within a minute at the route's 10/min @Throttle limit", async () => {
      const url = "/api/jobs/00000000-0000-4000-8000-000000000000/export";
      for (let i = 0; i < 10; i++) {
        const res = await request(app.getHttpServer()).post(url);
        expect(res.status).not.toBe(429);
      }
      await request(app.getHttpServer()).post(url).expect(429);
    });
  });
});
