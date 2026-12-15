-- CreateTable (B4, FR-017): export package metadata. Additive only — no
-- existing table, column or constraint is altered.
CREATE TABLE "ExportPackage" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "clipCount" INTEGER NOT NULL DEFAULT 0,
    "includedCount" INTEGER NOT NULL DEFAULT 0,
    "excludedCount" INTEGER NOT NULL DEFAULT 0,
    "storageKey" TEXT,
    "bytes" INTEGER,
    "manifestJson" JSONB,
    "errorMessage" TEXT,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ExportPackage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExportPackage_projectId_status_idx" ON "ExportPackage"("projectId", "status");

-- CreateIndex
CREATE INDEX "ExportPackage_status_createdAt_idx" ON "ExportPackage"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "ExportPackage" ADD CONSTRAINT "ExportPackage_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
