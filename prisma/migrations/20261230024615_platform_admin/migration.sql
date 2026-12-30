-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "suspendedAt" TIMESTAMP(3),
ADD COLUMN     "suspendedReason" TEXT;

-- CreateTable
CREATE TABLE "PlatformLog" (
    "id" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "organisationId" TEXT,
    "targetId" TEXT,
    "label" TEXT NOT NULL,
    "detail" JSONB,
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlatformLog_createdAt_idx" ON "PlatformLog"("createdAt");

-- CreateIndex
CREATE INDEX "PlatformLog_organisationId_createdAt_idx" ON "PlatformLog"("organisationId", "createdAt");
