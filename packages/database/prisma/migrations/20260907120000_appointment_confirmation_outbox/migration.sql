CREATE TYPE "AppointmentNotificationStatus" AS ENUM ('PENDING', 'QUEUED', 'SENT', 'FAILED');

CREATE TABLE "appointment_notifications" (
  "id" UUID NOT NULL,
  "clinic_id" UUID NOT NULL,
  "appointment_id" UUID NOT NULL,
  "purpose" TEXT NOT NULL,
  "generation" INTEGER NOT NULL DEFAULT 1,
  "status" "AppointmentNotificationStatus" NOT NULL DEFAULT 'PENDING',
  "portal_token_ciphertext" TEXT NOT NULL,
  "portal_token_key_version" INTEGER NOT NULL,
  "message_id" UUID,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "last_error" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "appointment_notifications_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "appointment_notifications_message_id_key" ON "appointment_notifications"("message_id");
CREATE UNIQUE INDEX "appointment_notifications_clinic_id_appointment_id_purpose_generation_key" ON "appointment_notifications"("clinic_id", "appointment_id", "purpose", "generation");
CREATE INDEX "appointment_notifications_status_updated_at_idx" ON "appointment_notifications"("status", "updated_at");
CREATE INDEX "appointment_notifications_clinic_id_appointment_id_created_at_idx" ON "appointment_notifications"("clinic_id", "appointment_id", "created_at");

ALTER TABLE "appointment_notifications" ADD CONSTRAINT "appointment_notifications_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "appointment_notifications" ADD CONSTRAINT "appointment_notifications_clinic_id_appointment_id_fkey" FOREIGN KEY ("clinic_id", "appointment_id") REFERENCES "appointments"("clinic_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "appointment_notifications" ADD CONSTRAINT "appointment_notifications_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;
