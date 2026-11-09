CREATE TYPE "OutboundSendState" AS ENUM (
  'NOT_STARTED',
  'SENDING',
  'ACKNOWLEDGED',
  'REJECTED',
  'UNCERTAIN'
);

ALTER TABLE "messages"
  ADD COLUMN "outbound_send_state" "OutboundSendState" NOT NULL DEFAULT 'NOT_STARTED',
  ADD COLUMN "outbound_send_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "outbound_send_started_at" TIMESTAMPTZ(3);

UPDATE "messages"
SET "outbound_send_state" = 'ACKNOWLEDGED'
WHERE "direction" = 'OUTBOUND'
  AND "provider_message_id" IS NOT NULL;

UPDATE "messages"
SET "outbound_send_state" = 'REJECTED'
WHERE "direction" = 'OUTBOUND'
  AND "status" = 'FAILED'
  AND "provider_message_id" IS NULL;

CREATE INDEX "messages_clinic_id_outbound_send_state_updated_at_idx"
  ON "messages"("clinic_id", "outbound_send_state", "updated_at");
