-- AlterTable
ALTER TABLE "DigitalProfile" ADD COLUMN     "askVisitors" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "EmailMessage" ADD COLUMN     "dedupeKey" TEXT,
ADD COLUMN     "fromMailbox" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Membership" ADD COLUMN     "prefs" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "aiAllowed" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "Mailbox" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "fromName" TEXT NOT NULL,
    "host" TEXT,
    "port" INTEGER,
    "username" TEXT,
    "secretEnc" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CONNECTED',
    "statusReason" TEXT,
    "autoOn" BOOLEAN NOT NULL DEFAULT false,
    "autoSubject" TEXT NOT NULL DEFAULT '',
    "autoBody" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Mailbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportMessage" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "staffId" TEXT,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "SupportMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProfileStat" (
    "profileId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ProfileStat_pkey" PRIMARY KEY ("profileId","day","kind","name")
);

-- CreateTable
CREATE TABLE "ProfileInquiry" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "contactId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'inquiry',
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT NOT NULL DEFAULT '',
    "message" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "ProfileInquiry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Mailbox_organisationId_userId_key" ON "Mailbox"("organisationId", "userId");

-- CreateIndex
CREATE INDEX "SupportMessage_organisationId_userId_createdAt_idx" ON "SupportMessage"("organisationId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "SupportMessage_readAt_createdAt_idx" ON "SupportMessage"("readAt", "createdAt");

-- CreateIndex
CREATE INDEX "ProfileInquiry_profileId_createdAt_idx" ON "ProfileInquiry"("profileId", "createdAt");

-- CreateIndex
CREATE INDEX "ProfileInquiry_contactId_idx" ON "ProfileInquiry"("contactId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailMessage_dedupeKey_key" ON "EmailMessage"("dedupeKey");

-- AddForeignKey
ALTER TABLE "Mailbox" ADD CONSTRAINT "Mailbox_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfileStat" ADD CONSTRAINT "ProfileStat_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "DigitalProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfileInquiry" ADD CONSTRAINT "ProfileInquiry_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfileInquiry" ADD CONSTRAINT "ProfileInquiry_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "DigitalProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfileInquiry" ADD CONSTRAINT "ProfileInquiry_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Inquiries that arrived before this list existed. Their text is in the note that each one left on its contact.
INSERT INTO "ProfileInquiry" ("id", "organisationId", "profileId", "contactId", "name", "phone", "email", "message", "createdAt", "readAt")
SELECT 'old' || n."id", n."organisationId", p."id", c."id", c."name",
  COALESCE((SELECT m."value" FROM "ContactMethod" m WHERE m."contactId" = c."id" AND m."kind" = 'PHONE' ORDER BY m."isPrimary" DESC LIMIT 1), ''),
  COALESCE((SELECT m."value" FROM "ContactMethod" m WHERE m."contactId" = c."id" AND m."kind" = 'EMAIL' ORDER BY m."isPrimary" DESC LIMIT 1), ''),
  btrim(regexp_replace(replace(n."body", 'Inquiry from the digital card.', ''), E'\n\nSent as: .*$', '')), n."createdAt", n."createdAt"
FROM "ContactNote" n
JOIN "Contact" c ON c."id" = n."contactId"
JOIN "DigitalProfile" p ON p."organisationId" = n."organisationId" AND p."userId" = n."authorId"
WHERE n."source" = 'digital_card' AND n."deletedAt" IS NULL AND n."body" LIKE 'Inquiry from the digital card.%';
