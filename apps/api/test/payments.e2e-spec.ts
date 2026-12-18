import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { AppModule } from "../src/app.module";

describe("Payments (e2e)", () => {
  let app: INestApplication;

  beforeAll(async () => {
    // The point of the webhook test below is that the route is reachable
    // WITHOUT authentication; Stripe signature correctness is not under test.
    // Without a configured secret the controller answers 503 before it ever
    // looks at the request, which would make the assertion depend on whatever
    // happens to be in the developer's local .env.
    if (!process.env.STRIPE_WEBHOOK_SECRET) {
      process.env.STRIPE_WEBHOOK_SECRET = "whsec_e2e_dummy_secret";
    }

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

  describe("POST /api/payments/checkout", () => {
    it("rejects checkout without auth", () => {
      return request(app.getHttpServer())
        .post("/api/payments/checkout")
        .send({ plan: "pro", successUrl: "/success", cancelUrl: "/cancel" })
        .expect(401);
    });
  });

  describe("POST /api/payments/webhook", () => {
    it("accepts webhook without JWT auth (public endpoint)", () => {
      return request(app.getHttpServer())
        .post("/api/payments/webhook")
        .set("stripe-signature", "fake-signature")
        .send({ type: "checkout.session.completed" })
        .expect((res) => {
          expect([200, 400]).toContain(res.status);
        });
    });

    // C7 (audit S-8): @SkipThrottle binds now (the forRoot entry is named
    // "default", which the decorator defaults to). Stripe drops events when
    // it receives 429s, so the webhook must never be throttled — 105 rapid
    // requests exceed the default 100/min tier without a single 429. Under
    // the old config @SkipThrottle was inert and this capped at 20/min.
    it("is never rate-limited (@SkipThrottle holds past the default 100/min tier)", async () => {
      for (let i = 0; i < 105; i++) {
        const res = await request(app.getHttpServer())
          .post("/api/payments/webhook")
          .set("stripe-signature", "fake-signature")
          .send({ type: "checkout.session.completed" });
        expect(res.status).not.toBe(429);
      }
    });
  });

  describe("POST /api/payments/portal", () => {
    it("rejects portal request without auth", () => {
      return request(app.getHttpServer())
        .post("/api/payments/portal")
        .send({ returnUrl: "/dashboard" })
        .expect(401);
    });
  });
});
