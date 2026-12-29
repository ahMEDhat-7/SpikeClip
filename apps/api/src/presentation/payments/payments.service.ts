import { Injectable, Logger, BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { UserRepository, USER_REPOSITORY } from "../../domain/repositories/user.repository";
import { Inject } from "@nestjs/common";
import { PlanTier, type PlanTierValue, PLAN_LIMITS, BillingInterval } from "@spikeclip/shared";
import { PrismaService } from "../../infrastructure/database/prisma.service";

const PLACEHOLDER_PRICE_IDS = new Set(["price_pro_monthly", "price_pro_yearly", "price_team_monthly", "price_team_yearly"]);

const PLAN_PRICES: Record<string, { monthly: string; yearly: string }> = {
  [PlanTier.PRO]: {
    monthly: process.env.STRIPE_PRO_MONTHLY_PRICE_ID || "",
    yearly: process.env.STRIPE_PRO_YEARLY_PRICE_ID || "",
  },
  [PlanTier.TEAM]: {
    monthly: process.env.STRIPE_TEAM_MONTHLY_PRICE_ID || "",
    yearly: process.env.STRIPE_TEAM_YEARLY_PRICE_ID || "",
  },
};

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly stripe: Stripe | null;

  constructor(
    @Inject(USER_REPOSITORY) private readonly userRepository: UserRepository,
    private readonly prisma: PrismaService,
  ) {
    const secretKey = process.env.STRIPE_SECRET_KEY;
    if (!secretKey) {
      this.logger.warn("STRIPE_SECRET_KEY not set — payments disabled");
      this.stripe = null;
      return;
    }
    try {
      this.stripe = new Stripe(secretKey, {
        apiVersion: "2026-06-24.dahlia",
      });
    } catch (err) {
      this.logger.error(`Failed to initialize Stripe: ${err instanceof Error ? err.message : err}`);
      this.stripe = null;
    }
  }

  async createCheckoutSession(
    userId: string,
    email: string,
    plan: "pro" | "team",
    interval: "monthly" | "yearly" = BillingInterval.MONTHLY,
    successUrl?: string,
    cancelUrl?: string,
    requestIdempotencyKey?: string
  ): Promise<{ url: string }> {
    if (!this.stripe) {
      throw new BadRequestException("Stripe is not configured");
    }

    let user = await this.userRepository.findById(userId);
    if (!user) throw new BadRequestException("User not found");

    let customerId = user.stripeCustomerId;

    if (!customerId) {
      const customer = await this.stripe.customers.create({
        email: user.email,
        metadata: { userId: user.id },
      });
      customerId = customer.id;
      await this.userRepository.update(userId, { stripeCustomerId: customerId });
    }

    const priceId = PLAN_PRICES[plan][interval];
    if (!/^price_[A-Za-z0-9]+$/.test(priceId) || PLACEHOLDER_PRICE_IDS.has(priceId)) {
      throw new ServiceUnavailableException("The selected subscription price is not configured");
    }
    const idempotencyKey = requestIdempotencyKey ?? randomUUID();

    const session = await this.stripe.checkout.sessions.create(
      {
        customer: customerId,
        mode: "subscription",
        line_items: [{ price: priceId, quantity: 1 }],
        success_url: this.resolveFrontendUrl(successUrl, "/dashboard?upgraded=true"),
        cancel_url: this.resolveFrontendUrl(cancelUrl, "/pricing"),
        metadata: { userId: user.id, plan },
        subscription_data: { metadata: { userId: user.id, plan } },
      },
      { idempotencyKey: `checkout_${user.id}_${idempotencyKey}` }
    );

    this.logger.log(`Checkout session created for user ${userId}: ${session.id}`);

    return { url: session.url! };
  }

  async createPortalSession(userId: string, returnUrl?: string): Promise<{ url: string }> {
    if (!this.stripe) {
      throw new BadRequestException("Stripe is not configured");
    }

    const user = await this.userRepository.findById(userId);
    if (!user?.stripeCustomerId) {
      throw new BadRequestException("No Stripe customer found");
    }

    const session = await this.stripe.billingPortal.sessions.create({
      customer: user.stripeCustomerId,
      return_url: this.resolveFrontendUrl(returnUrl, "/dashboard"),
    });

    this.logger.log(`Portal session created for user ${userId}`);

    return { url: session.url };
  }

  private webhookIdentifiers(event: Stripe.Event): { objectId: string | null; customerId: string | null } {
    const object = event.data.object as unknown as { id?: unknown; customer?: unknown };
    const customer = object.customer;
    const customerId = typeof customer === "string" ? customer :
      typeof customer === "object" && customer !== null && "id" in customer && typeof (customer as { id?: unknown }).id === "string"
        ? (customer as { id: string }).id : null;
    return {
      objectId: typeof object.id === "string" ? object.id : null,
      customerId,
    };
  }

  private async isStaleSubscriptionEvent(event: Stripe.Event): Promise<boolean> {
    if (event.type !== "customer.subscription.updated" && event.type !== "customer.subscription.deleted") return false;
    const { objectId } = this.webhookIdentifiers(event);
    if (!objectId) return false;
    const newer = await this.prisma.stripeWebhookEvent.findFirst({
      where: {
        stripeObjectId: objectId,
        status: "processed",
        eventType: { in: ["customer.subscription.updated", "customer.subscription.deleted"] },
        stripeCreatedAt: { gt: new Date(event.created * 1000) },
      },
      select: { eventId: true },
    });
    return newer !== null;
  }
  async handleWebhook(event: Stripe.Event): Promise<void> {
    if (!this.stripe) {
      this.logger.warn("Stripe not configured — ignoring webhook event");
      return;
    }

    const now = new Date();
    const leaseUntil = new Date(now.getTime() + 5 * 60 * 1000);
    const identifiers = this.webhookIdentifiers(event);
    let claimed = false;
    try {
      await this.prisma.stripeWebhookEvent.create({
        data: {
          eventId: event.id,
          eventType: event.type,
          stripeCreatedAt: new Date(event.created * 1000),
          stripeObjectId: identifiers.objectId,
          stripeCustomerId: identifiers.customerId,
          status: "processing",
          attempts: 1,
          leaseUntil,
        },
      });
      claimed = true;
    } catch (error) {
      // A unique-key conflict means Stripe redelivered the same event. Only a
      // failed or expired processing lease may be reclaimed; processed events
      // and actively handled deliveries are acknowledged without side effects.
      const code = typeof error === "object" && error !== null && "code" in error
        ? (error as { code?: unknown }).code
        : undefined;
      if (code !== "P2002") throw error;
      const result = await this.prisma.stripeWebhookEvent.updateMany({
        where: {
          eventId: event.id,
          OR: [
            { status: "failed" },
            { status: "processing", leaseUntil: { lt: now } },
          ],
        },
        data: {
          eventType: event.type,
          stripeCreatedAt: new Date(event.created * 1000),
          stripeObjectId: identifiers.objectId,
          stripeCustomerId: identifiers.customerId,
          status: "processing",
          attempts: { increment: 1 },
          leaseUntil,
          lastError: null,
        },
      });
      claimed = result.count === 1;
    }

    if (!claimed) {
      this.logger.debug(`Acknowledging duplicate/in-flight Stripe event ${event.id}`);
      return;
    }

    try {
      if (await this.isStaleSubscriptionEvent(event)) {
        this.logger.debug(`Ignoring stale Stripe subscription event ${event.id}`);
      } else {
        await this.processWebhookEvent(event);
      }
      await this.prisma.stripeWebhookEvent.updateMany({
        where: { eventId: event.id, status: "processing" },
        data: { status: "processed", processedAt: new Date(), leaseUntil: null, lastError: null },
      });
    } catch (error) {
      await this.prisma.stripeWebhookEvent.updateMany({
        where: { eventId: event.id, status: "processing" },
        data: {
          status: "failed",
          leaseUntil: null,
          lastError: error instanceof Error ? error.constructor.name.slice(0, 80) : "UnknownError",
        },
      }).catch((ledgerError: unknown) => {
        this.logger.error(`Could not persist Stripe webhook failure state for ${event.id}: ${ledgerError instanceof Error ? ledgerError.constructor.name : "UnknownError"}`);
      });
      throw error;
    }
  }

  private async processWebhookEvent(event: Stripe.Event): Promise<void> {
    if (!this.stripe) {
      this.logger.warn("Stripe not configured — ignoring webhook event");
      return;
    }
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        const userId = session.metadata?.userId;
        const plan = session.metadata?.plan;
        const customerId = typeof session.customer === "string"
          ? session.customer
          : session.customer?.id;
        const owner = customerId
          ? await this.userRepository.findByStripeCustomerId(customerId)
          : null;
        // Metadata is not an ownership proof. The Stripe customer must already
        // be bound to the same local account before a paid plan is activated.
        if (userId && owner?.id === userId && (plan === "pro" || plan === "team")) {
          await this.activatePlan(userId, plan);
        } else {
          this.logger.warn("Ignoring checkout completion with unverified customer ownership");
        }
        break;
      }
      case "customer.subscription.updated": {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId = typeof subscription.customer === "string"
          ? subscription.customer
          : subscription.customer.id;
        const owner = await this.userRepository.findByStripeCustomerId(customerId);
        const metadataUserId = subscription.metadata?.userId;
        if (!owner || (metadataUserId && metadataUserId !== owner.id)) {
          this.logger.warn("Ignoring subscription update with unverified customer ownership");
          break;
        }
        const resolvedUserId = owner.id;
        if (resolvedUserId) {
          const status = subscription.status;
          if (status === "active") {
            const priceId = subscription.items.data[0]?.price?.id;
            const plan = this.resolvePlanFromPriceId(priceId);
            if (plan) await this.activatePlan(resolvedUserId, plan);
          } else if (status === "canceled" || status === "unpaid") {
            await this.deactivatePlan(resolvedUserId);
          }
        }
        break;
      }
      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId = typeof subscription.customer === "string"
          ? subscription.customer
          : subscription.customer.id;
        const owner = await this.userRepository.findByStripeCustomerId(customerId);
        const metadataUserId = subscription.metadata?.userId;
        if (!owner || (metadataUserId && metadataUserId !== owner.id)) {
          this.logger.warn("Ignoring subscription deletion with unverified customer ownership");
          break;
        }
        await this.deactivatePlan(owner.id);
        break;
      }
      case "invoice.payment_failed": {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId = invoice.customer as string;
        const user = await this.userRepository.findByStripeCustomerId(customerId);
        if (user) {
          this.logger.warn(`Payment failed for user ${user.id}`);
        }
        break;
      }
      default:
        this.logger.debug(`Unhandled Stripe event: ${event.type}`);
    }
  }

  verifyWebhookSignature(payload: Buffer | string, sig: string, secret: string): Stripe.Event {
    if (!this.stripe) {
      throw new BadRequestException("Stripe is not configured");
    }
    return this.stripe.webhooks.constructEvent(payload, sig, secret);
  }

  /**
   * Stripe return URLs are supplied by the browser. Resolve them against the
   * configured frontend origin and reject cross-origin destinations to prevent
   * checkout/portal open redirects and trusted-brand phishing links.
   */
  private resolveFrontendUrl(value: string | undefined, fallbackPath: string): string {
    const configuredOrigin = process.env.FRONTEND_URL || "http://localhost:3000";
    let base: URL;
    let destination: URL;
    try {
      base = new URL(configuredOrigin);
      destination = new URL(value || fallbackPath, base);
    } catch {
      throw new BadRequestException("Invalid frontend return URL configuration");
    }

    if (
      !["http:", "https:"].includes(base.protocol) ||
      destination.origin !== base.origin ||
      !["http:", "https:"].includes(destination.protocol) ||
      destination.username ||
      destination.password
    ) {
      throw new BadRequestException("Return URL must remain on the configured frontend origin");
    }
    if (process.env.NODE_ENV?.toLowerCase() === "production" && base.protocol !== "https:") {
      throw new BadRequestException("Production frontend URLs must use HTTPS");
    }
    return destination.toString();
  }

  private async activatePlan(userId: string, plan: string): Promise<void> {
    const limits = PLAN_LIMITS[plan as keyof typeof PLAN_LIMITS];
    if (!limits) return;

    await this.userRepository.update(userId, {
      plan: plan as PlanTierValue,
      analysesLimit: limits.analysesLimit,
      scenesLimit: limits.scenesLimit,
      clipsLimit: limits.clipsLimit,
    });

    this.logger.log(`Plan activated: user=${userId}, plan=${plan}`);
  }

  private async deactivatePlan(userId: string): Promise<void> {
    const limits = PLAN_LIMITS[PlanTier.FREE];
    await this.userRepository.update(userId, {
      plan: PlanTier.FREE,
      analysesLimit: limits.analysesLimit,
      scenesLimit: limits.scenesLimit,
      clipsLimit: limits.clipsLimit,
    });

    this.logger.log(`Plan deactivated to free: user=${userId}`);
  }

  private resolvePlanFromPriceId(priceId?: string): string | null {
    if (!priceId) return null;
    for (const [plan, prices] of Object.entries(PLAN_PRICES)) {
      if (prices.monthly === priceId || prices.yearly === priceId) return plan;
    }
    return null;
  }
}
