ALTER TABLE "patients" ADD COLUMN "deleted_at" TIMESTAMPTZ(3);
ALTER TABLE "clinics" ADD COLUMN "deleted_at" TIMESTAMPTZ(3);
CREATE INDEX "patients_clinic_id_deleted_at_idx" ON "patients"("clinic_id", "deleted_at");
CREATE INDEX "clinics_deleted_at_idx" ON "clinics"("deleted_at");

-- Keep security/operational audit trails after an explicitly confirmed clinic purge.
ALTER TABLE "audit_logs" ADD COLUMN "deleted_clinic_id" UUID;
ALTER TABLE "audit_logs" ALTER COLUMN "clinic_id" DROP NOT NULL;
ALTER TABLE "audit_logs" DROP CONSTRAINT "audit_logs_clinic_id_fkey";
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_clinic_id_fkey"
  FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "purged_message_references" (
 "clinic_id" UUID NOT NULL REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "message_id" UUID NOT NULL,
 "provider_message_id" TEXT,
 PRIMARY KEY ("clinic_id", "message_id")
);
CREATE UNIQUE INDEX "purged_message_references_clinic_id_provider_message_id_key" ON "purged_message_references"("clinic_id", "provider_message_id");
