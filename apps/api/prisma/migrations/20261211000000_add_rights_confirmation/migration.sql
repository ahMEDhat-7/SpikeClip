-- Add rights confirmation to ProjectSource
ALTER TABLE "ProjectSource" ADD COLUMN "rightsConfirmed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ProjectSource" ADD COLUMN "rightsConfirmedAt" TIMESTAMP(3);
ALTER TABLE "ProjectSource" ADD COLUMN "rightsConfirmedBy" TEXT;
