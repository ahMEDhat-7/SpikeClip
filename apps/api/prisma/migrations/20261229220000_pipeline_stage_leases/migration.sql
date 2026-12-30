-- Fence pipeline stage execution with renewable leases.
ALTER TABLE "StageExecution" ADD COLUMN "claimToken" TEXT, ADD COLUMN "leaseExpiresAt" TIMESTAMP(3), ADD COLUMN "heartbeatAt" TIMESTAMP(3);
CREATE INDEX "StageExecution_status_leaseExpiresAt_idx" ON "StageExecution"("status", "leaseExpiresAt");
