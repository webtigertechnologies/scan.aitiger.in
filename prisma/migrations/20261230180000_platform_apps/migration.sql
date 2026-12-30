-- Settings that server administrators enter in the panel, in place of the .env file.
CREATE TABLE "PlatformApp" (
    "id" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "secretEnc" TEXT NOT NULL,
    "lastError" TEXT,
    "lastErrorAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformApp_pkey" PRIMARY KEY ("id")
);

-- Where a workspace gets its invoices and account notices.
ALTER TABLE "Organisation" ADD COLUMN "billingEmail" TEXT;
