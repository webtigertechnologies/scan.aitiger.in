-- The card is now part of every account instead of an optional module.
-- Pages that were hidden because the module was off stay hidden.
UPDATE "DigitalProfile" p SET "published" = false
FROM "Organisation" o
WHERE o."id" = p."organisationId" AND COALESCE(o."features"->>'profile', 'false') <> 'true';

ALTER TABLE "DigitalProfile" ADD COLUMN "card" JSONB NOT NULL DEFAULT '{}';

-- Move what people already wrote into the new shape. The app fills in the parts that are missing.
UPDATE "DigitalProfile" p SET "card" = jsonb_build_object(
  'name', u."name",
  'title', COALESCE(p."headline", ''),
  'about', COALESCE(p."bio", ''),
  'phone', COALESCE(p."phone", ''),
  'email', COALESCE(p."email", ''),
  'website', COALESCE(p."website", ''),
  'business', jsonb_build_object('name', o."name"),
  'products', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', s)) FROM unnest(p."services") s), '[]'::jsonb),
  'buttons', p."links" || CASE WHEN COALESCE(p."videoUrl", '') = '' THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('label', 'Watch video', 'url', p."videoUrl")) END,
  'inquiry', jsonb_build_object('on', false)
)
FROM "User" u, "Organisation" o
WHERE u."id" = p."userId" AND o."id" = p."organisationId";

ALTER TABLE "DigitalProfile" DROP COLUMN "headline", DROP COLUMN "bio", DROP COLUMN "phone", DROP COLUMN "email", DROP COLUMN "website", DROP COLUMN "videoUrl", DROP COLUMN "services", DROP COLUMN "links";

CREATE TABLE "CardDomain" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "verifiedHost" TEXT,
    "token" TEXT NOT NULL,
    "pointsHere" BOOLEAN NOT NULL DEFAULT false,
    "checkedAt" TIMESTAMP(3),
    "problem" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CardDomain_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CardDomain_profileId_key" ON "CardDomain"("profileId");
CREATE UNIQUE INDEX "CardDomain_verifiedHost_key" ON "CardDomain"("verifiedHost");
CREATE INDEX "CardDomain_organisationId_idx" ON "CardDomain"("organisationId");
ALTER TABLE "CardDomain" ADD CONSTRAINT "CardDomain_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "DigitalProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
