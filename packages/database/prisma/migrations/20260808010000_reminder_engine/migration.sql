ALTER TABLE "clinics"
  ADD COLUMN "reminder_24_hour_enabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "reminder_2_hour_enabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "reminder_records"
  ADD COLUMN "message_id" UUID;

CREATE UNIQUE INDEX "reminder_records_message_id_key"
  ON "reminder_records"("message_id");

ALTER TABLE "reminder_records"
  ADD CONSTRAINT "reminder_records_message_id_fkey"
  FOREIGN KEY ("message_id") REFERENCES "messages"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

