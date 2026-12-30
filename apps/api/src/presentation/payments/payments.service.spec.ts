import Stripe from "stripe";
import { PaymentsService } from "./payments.service";
import type { UserRepository } from "../../domain/repositories/user.repository";
import type { PrismaService } from "../../infrastructure/database/prisma.service";

describe("PaymentsService Stripe webhook ledger", () => {
  const originalSecret = process.env.STRIPE_SECRET_KEY;
  let service: PaymentsService;
  let prisma: {
    stripeWebhookEvent: {
      create: jest.Mock;
      updateMany: jest.Mock;
      findFirst: jest.Mock;
    };
  };
  let users: Pick<UserRepository, "findByStripeCustomerId">;

  const event = (id: string): Stripe.Event => ({
    id,
    object: "event",
    api_version: "2026-06-24.dahlia",
    created: 1_800_000_000,
    data: {
      object: { id: "in_test", customer: "cus_test" },
      previous_attributes: undefined,
    },
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type: "invoice.payment_failed",
  }) as unknown as Stripe.Event;

  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = "sk_test_spikeclip_webhook_unit";
    prisma = {
      stripeWebhookEvent: {
        create: jest.fn().mockResolvedValue({ eventId: "evt_test" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    users = { findByStripeCustomerId: jest.fn().mockResolvedValue(null) };
    service = new PaymentsService(
      users as UserRepository,
      prisma as unknown as PrismaService,
    );
  });

  afterAll(() => {
    if (originalSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = originalSecret;
  });

  it("records a verified event as processed after applying it", async () => {
    await service.handleWebhook(event("evt_first"));

    expect(prisma.stripeWebhookEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventId: "evt_first",
          eventType: "invoice.payment_failed",
          status: "processing",
          attempts: 1,
        }),
      }),
    );
    expect(prisma.stripeWebhookEvent.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { eventId: "evt_first", status: "processing" },
        data: expect.objectContaining({ status: "processed", processedAt: expect.any(Date) }),
      }),
    );
  });

  it("does not process an event already processed or currently leased", async () => {
    prisma.stripeWebhookEvent.create.mockRejectedValue({ code: "P2002" });
    prisma.stripeWebhookEvent.updateMany.mockResolvedValueOnce({ count: 0 });

    await service.handleWebhook(event("evt_duplicate"));

    expect(users.findByStripeCustomerId).not.toHaveBeenCalled();
    expect(prisma.stripeWebhookEvent.updateMany).toHaveBeenCalledTimes(1);
  });

  it("reclaims a failed event and increments its attempt count", async () => {
    prisma.stripeWebhookEvent.create.mockRejectedValue({ code: "P2002" });
    prisma.stripeWebhookEvent.updateMany.mockResolvedValueOnce({ count: 1 });

    await service.handleWebhook(event("evt_retry"));

    expect(prisma.stripeWebhookEvent.updateMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({
          eventId: "evt_retry",
          OR: expect.arrayContaining([{ status: "failed" }]),
        }),
        data: expect.objectContaining({
          status: "processing",
          attempts: { increment: 1 },
        }),
      }),
    );
    expect(prisma.stripeWebhookEvent.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { eventId: "evt_retry", status: "processing" },
        data: expect.objectContaining({ status: "processed" }),
      }),
    );
  });

  it("ignores an older subscription event after a newer event for that subscription was processed", async () => {
    const subscriptionEvent = {
      ...event("evt_old_subscription"),
      type: "customer.subscription.deleted",
      data: { object: { id: "sub_test", customer: "cus_test" } },
      created: 1_800_000_000,
    } as unknown as Stripe.Event;
    prisma.stripeWebhookEvent.findFirst.mockResolvedValue({ eventId: "evt_newer_subscription" });
    await service.handleWebhook(subscriptionEvent);
    expect(prisma.stripeWebhookEvent.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ stripeObjectId: "sub_test", status: "processed" }),
    }));
    expect(users.findByStripeCustomerId).not.toHaveBeenCalled();
    expect(prisma.stripeWebhookEvent.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "processed" }),
    }));
  });
  it("marks a failed handler retryable without storing provider payloads", async () => {
    (users.findByStripeCustomerId as jest.Mock).mockRejectedValue(new Error("sensitive provider response"));
    await expect(service.handleWebhook(event("evt_failed"))).rejects.toThrow("sensitive provider response");

    expect(prisma.stripeWebhookEvent.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { eventId: "evt_failed", status: "processing" },
        data: expect.objectContaining({ status: "failed", lastError: "Error", leaseUntil: null }),
      }),
    );
  });
});
