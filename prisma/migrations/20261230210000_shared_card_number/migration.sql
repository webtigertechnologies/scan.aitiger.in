-- Conversations on the company's card number belong to a workspace but to none of its own numbers.
ALTER TABLE "WhatsAppConversation" ALTER COLUMN "assetId" DROP NOT NULL;
ALTER TABLE "WhatsAppConversation" ADD COLUMN "sharedKey" TEXT;
CREATE UNIQUE INDEX "WhatsAppConversation_sharedKey_key" ON "WhatsAppConversation"("sharedKey");

-- Where the cards that a person sends to that number are saved.
CREATE TABLE "CardInbox" (
    "userId" TEXT NOT NULL,
    "organisationId" TEXT,
    "waId" TEXT,
    "bsuid" TEXT,
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CardInbox_pkey" PRIMARY KEY ("userId")
);
CREATE UNIQUE INDEX "CardInbox_waId_key" ON "CardInbox"("waId");
CREATE UNIQUE INDEX "CardInbox_bsuid_key" ON "CardInbox"("bsuid");
CREATE UNIQUE INDEX "CardInbox_codeHash_key" ON "CardInbox"("codeHash");
ALTER TABLE "CardInbox" ADD CONSTRAINT "CardInbox_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
