-- A customer can connect WhatsApp with their own Meta app. What Meta reports about the account and its numbers is kept to show it.
ALTER TABLE "WhatsAppConnection" ADD COLUMN "appId" TEXT, ADD COLUMN "appSecretEnc" TEXT, ADD COLUMN "details" JSONB;
ALTER TABLE "WhatsAppAsset" ADD COLUMN "details" JSONB;
ALTER TABLE "WebhookEvent" ADD COLUMN "organisationId" TEXT, ADD COLUMN "appId" TEXT;
