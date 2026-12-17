-- C3b — retention snapshot (PRD §16: source/proxy purge at 30 days,
-- rendered clips at 90 days after project deletion; windows env-configurable
-- via RETENTION_*_DAYS). Additive table only; no existing column changes.
CREATE TABLE "RetentionRecord" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sourceKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "renderKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sourcePurgedAt" TIMESTAMP(3),
    "renderPurgedAt" TIMESTAMP(3),
    "purgedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RetentionRecord_pkey" PRIMARY KEY ("id")
);

-- One snapshot per deleted project (a re-delete cannot create a second).
CREATE UNIQUE INDEX "RetentionRecord_projectId_key" ON "RetentionRecord"("projectId");

-- The sweep reads: purgedAt IS NULL, oldest first.
CREATE INDEX "RetentionRecord_purgedAt_deletedAt_idx" ON "RetentionRecord"("purgedAt", "deletedAt");
