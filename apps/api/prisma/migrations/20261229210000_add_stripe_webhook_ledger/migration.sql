-- Durable Stripe webhook idempotency and crash recovery ledger.
CREATE TABLE "StripeWebhookEvent" (
  "eventId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "stripeCreatedAt" TIMESTAMP(3),
  "stripeObjectId" TEXT,
  "stripeCustomerId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'processing',
  "attempts" INTEGER NOT NULL DEFAULT 1,
  "leaseUntil" TIMESTAMP(3),
  "lastError" TEXT,
  "processedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StripeWebhookEvent_pkey" PRIMARY KEY ("eventId")
);
CREATE INDEX "StripeWebhookEvent_status_leaseUntil_idx" ON "StripeWebhookEvent"("status", "leaseUntil");
CREATE INDEX "StripeWebhookEvent_eventType_createdAt_idx" ON "StripeWebhookEvent"("eventType", "createdAt");
CREATE INDEX "StripeWebhookEvent_stripeObjectId_status_stripeCreatedAt_idx" ON "StripeWebhookEvent"("stripeObjectId", "status", "stripeCreatedAt");
