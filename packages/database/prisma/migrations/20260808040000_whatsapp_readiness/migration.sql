CREATE TYPE "CredentialValidationStatus" AS ENUM ('STORED', 'VALIDATED', 'INVALID', 'REVOKED');
CREATE TYPE "AssetValidationStatus" AS ENUM ('UNVALIDATED', 'VALIDATED', 'INVALID');
CREATE TYPE "WebhookSubscriptionStatus" AS ENUM ('NOT_CONFIGURED', 'CALLBACK_VERIFIED', 'SUBSCRIBED', 'ERROR');

ALTER TABLE "whatsapp_connections"
  ADD COLUMN "credentials_status" "CredentialValidationStatus" NOT NULL DEFAULT 'STORED',
  ADD COLUMN "assets_status" "AssetValidationStatus" NOT NULL DEFAULT 'UNVALIDATED',
  ADD COLUMN "subscription_status" "WebhookSubscriptionStatus" NOT NULL DEFAULT 'NOT_CONFIGURED',
  ADD COLUMN "credentials_validated_at" TIMESTAMPTZ(3),
  ADD COLUMN "assets_validated_at" TIMESTAMPTZ(3),
  ADD COLUMN "callback_verified_at" TIMESTAMPTZ(3),
  ADD COLUMN "subscription_updated_at" TIMESTAMPTZ(3),
  ADD COLUMN "last_successful_outbound_at" TIMESTAMPTZ(3),
  ADD COLUMN "last_error_code" TEXT,
  ADD COLUMN "last_error_at" TIMESTAMPTZ(3),
  ADD COLUMN "disconnected_at" TIMESTAMPTZ(3);

UPDATE "whatsapp_connections"
SET
  "subscription_status" = CASE
    WHEN "connection_status" = 'CONNECTED' THEN 'CALLBACK_VERIFIED'::"WebhookSubscriptionStatus"
    ELSE 'NOT_CONFIGURED'::"WebhookSubscriptionStatus"
  END,
  "callback_verified_at" = CASE
    WHEN "connection_status" = 'CONNECTED' THEN "updated_at"
    ELSE NULL
  END;

UPDATE "whatsapp_connections"
SET "connection_status" = 'PENDING'
WHERE "connection_status" = 'CONNECTED';

UPDATE "whatsapp_connections" AS connection
SET "last_successful_outbound_at" = sent."last_sent_at"
FROM (
  SELECT "clinic_id", MAX("updated_at") AS "last_sent_at"
  FROM "messages"
  WHERE
    "direction" = 'OUTBOUND'
    AND "provider_message_id" IS NOT NULL
    AND "status" IN ('SENT', 'DELIVERED', 'READ')
  GROUP BY "clinic_id"
) AS sent
WHERE connection."clinic_id" = sent."clinic_id";
