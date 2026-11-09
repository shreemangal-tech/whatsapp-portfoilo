ALTER TYPE "AppointmentPortalGrantStatus" ADD VALUE IF NOT EXISTS 'PENDING' BEFORE 'ACTIVE';

ALTER TABLE "appointment_notifications"
ADD COLUMN "grant_id" UUID,
ADD COLUMN "replaced_grant_id" UUID;

CREATE INDEX "appointment_notifications_clinic_id_grant_id_idx"
ON "appointment_notifications"("clinic_id", "grant_id");

CREATE INDEX "appointment_notifications_clinic_id_replaced_grant_id_idx"
ON "appointment_notifications"("clinic_id", "replaced_grant_id");

CREATE UNIQUE INDEX "appointment_portal_grants_clinic_id_id_key"
ON "appointment_portal_grants"("clinic_id", "id");

ALTER TABLE "appointment_notifications"
ADD CONSTRAINT "appointment_notifications_clinic_id_grant_id_fkey"
FOREIGN KEY ("clinic_id", "grant_id")
REFERENCES "appointment_portal_grants"("clinic_id", "id")
ON DELETE CASCADE ON UPDATE CASCADE;
