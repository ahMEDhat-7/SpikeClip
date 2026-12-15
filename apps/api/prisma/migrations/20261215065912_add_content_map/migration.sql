-- CreateTable
CREATE TABLE "ContentMap" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "projectSourceId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "language" TEXT,
    "segments" JSONB NOT NULL,
    "provenanceJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContentMap_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContentMap_projectId_idx" ON "ContentMap"("projectId");

-- CreateIndex
CREATE INDEX "ContentMap_projectSourceId_idx" ON "ContentMap"("projectSourceId");

-- CreateIndex
CREATE UNIQUE INDEX "ContentMap_projectSourceId_version_key" ON "ContentMap"("projectSourceId", "version");

-- AddForeignKey
ALTER TABLE "ContentMap" ADD CONSTRAINT "ContentMap_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentMap" ADD CONSTRAINT "ContentMap_projectSourceId_fkey" FOREIGN KEY ("projectSourceId") REFERENCES "ProjectSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;
