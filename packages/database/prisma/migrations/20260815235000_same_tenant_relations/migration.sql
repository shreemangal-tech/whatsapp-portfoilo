-- Add the tenant key to the doctor/service join before enforcing ownership.
ALTER TABLE "doctor_services" ADD COLUMN "clinic_id" UUID;

UPDATE "doctor_services" AS ds
SET "clinic_id" = d."clinic_id"
FROM "doctors" AS d
WHERE d."id" = ds."doctor_id";

-- Stop before adding constraints if existing rows contain tenant mismatches.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "doctor_services" ds
    JOIN "services" s ON s."id" = ds."service_id"
    WHERE ds."clinic_id" IS NULL OR s."clinic_id" <> ds."clinic_id"
  ) THEN RAISE EXCEPTION 'Cross-clinic doctor service relationship found'; END IF;

  IF EXISTS (SELECT 1 FROM "doctor_weekly_schedules" c JOIN "doctors" p ON p."id" = c."doctor_id" WHERE c."clinic_id" <> p."clinic_id")
    OR EXISTS (SELECT 1 FROM "doctor_schedule_breaks" c JOIN "doctors" p ON p."id" = c."doctor_id" WHERE c."clinic_id" <> p."clinic_id")
    OR EXISTS (SELECT 1 FROM "doctor_schedule_exceptions" c JOIN "doctors" p ON p."id" = c."doctor_id" WHERE c."clinic_id" <> p."clinic_id")
  THEN RAISE EXCEPTION 'Cross-clinic doctor schedule relationship found'; END IF;

  IF EXISTS (SELECT 1 FROM "appointments" c JOIN "patients" p ON p."id" = c."patient_id" WHERE c."clinic_id" <> p."clinic_id")
    OR EXISTS (SELECT 1 FROM "appointments" c JOIN "doctors" p ON p."id" = c."doctor_id" WHERE c."clinic_id" <> p."clinic_id")
    OR EXISTS (SELECT 1 FROM "appointments" c JOIN "services" p ON p."id" = c."service_id" WHERE c."service_id" IS NOT NULL AND c."clinic_id" <> p."clinic_id")
  THEN RAISE EXCEPTION 'Cross-clinic appointment relationship found'; END IF;

  IF EXISTS (SELECT 1 FROM "appointment_events" c JOIN "appointments" p ON p."id" = c."appointment_id" WHERE c."clinic_id" <> p."clinic_id")
    OR EXISTS (SELECT 1 FROM "conversations" c JOIN "patients" p ON p."id" = c."patient_id" WHERE c."clinic_id" <> p."clinic_id")
    OR EXISTS (SELECT 1 FROM "messages" c JOIN "conversations" p ON p."id" = c."conversation_id" WHERE c."clinic_id" <> p."clinic_id")
    OR EXISTS (SELECT 1 FROM "webhook_events" c JOIN "whatsapp_connections" p ON p."id" = c."whatsapp_connection_id" WHERE c."clinic_id" <> p."clinic_id")
    OR EXISTS (SELECT 1 FROM "reminder_records" c JOIN "appointments" p ON p."id" = c."appointment_id" WHERE c."clinic_id" <> p."clinic_id")
  THEN RAISE EXCEPTION 'Cross-clinic operational relationship found'; END IF;
END $$;

ALTER TABLE "doctor_services" ALTER COLUMN "clinic_id" SET NOT NULL;

ALTER TABLE "doctors" ADD CONSTRAINT "doctors_clinic_id_id_key" UNIQUE ("clinic_id", "id");
ALTER TABLE "services" ADD CONSTRAINT "services_clinic_id_id_key" UNIQUE ("clinic_id", "id");
ALTER TABLE "patients" ADD CONSTRAINT "patients_clinic_id_id_key" UNIQUE ("clinic_id", "id");
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_clinic_id_id_key" UNIQUE ("clinic_id", "id");
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_clinic_id_id_key" UNIQUE ("clinic_id", "id");
ALTER TABLE "messages" ADD CONSTRAINT "messages_clinic_id_id_key" UNIQUE ("clinic_id", "id");
ALTER TABLE "whatsapp_connections" ADD CONSTRAINT "whatsapp_connections_clinic_id_id_key" UNIQUE ("clinic_id", "id");

CREATE INDEX "doctor_services_clinic_id_idx" ON "doctor_services"("clinic_id");

ALTER TABLE "doctor_services" ADD CONSTRAINT "doctor_services_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE;
ALTER TABLE "doctor_services" ADD CONSTRAINT "doctor_services_doctor_tenant_fkey" FOREIGN KEY ("clinic_id", "doctor_id") REFERENCES "doctors"("clinic_id", "id") ON DELETE CASCADE;
ALTER TABLE "doctor_services" ADD CONSTRAINT "doctor_services_service_tenant_fkey" FOREIGN KEY ("clinic_id", "service_id") REFERENCES "services"("clinic_id", "id") ON DELETE CASCADE;

ALTER TABLE "doctor_weekly_schedules" ADD CONSTRAINT "doctor_weekly_schedules_tenant_fkey" FOREIGN KEY ("clinic_id", "doctor_id") REFERENCES "doctors"("clinic_id", "id") ON DELETE CASCADE;
ALTER TABLE "doctor_schedule_breaks" ADD CONSTRAINT "doctor_schedule_breaks_tenant_fkey" FOREIGN KEY ("clinic_id", "doctor_id") REFERENCES "doctors"("clinic_id", "id") ON DELETE CASCADE;
ALTER TABLE "doctor_schedule_exceptions" ADD CONSTRAINT "doctor_schedule_exceptions_tenant_fkey" FOREIGN KEY ("clinic_id", "doctor_id") REFERENCES "doctors"("clinic_id", "id") ON DELETE CASCADE;

ALTER TABLE "appointments" ADD CONSTRAINT "appointments_patient_tenant_fkey" FOREIGN KEY ("clinic_id", "patient_id") REFERENCES "patients"("clinic_id", "id") ON DELETE RESTRICT;
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_doctor_tenant_fkey" FOREIGN KEY ("clinic_id", "doctor_id") REFERENCES "doctors"("clinic_id", "id") ON DELETE RESTRICT;
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_service_tenant_fkey" FOREIGN KEY ("clinic_id", "service_id") REFERENCES "services"("clinic_id", "id") ON DELETE RESTRICT;
ALTER TABLE "appointment_events" ADD CONSTRAINT "appointment_events_tenant_fkey" FOREIGN KEY ("clinic_id", "appointment_id") REFERENCES "appointments"("clinic_id", "id") ON DELETE CASCADE;
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_patient_tenant_fkey" FOREIGN KEY ("clinic_id", "patient_id") REFERENCES "patients"("clinic_id", "id") ON DELETE RESTRICT;
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_tenant_fkey" FOREIGN KEY ("clinic_id", "conversation_id") REFERENCES "conversations"("clinic_id", "id") ON DELETE CASCADE;
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_connection_tenant_fkey" FOREIGN KEY ("clinic_id", "whatsapp_connection_id") REFERENCES "whatsapp_connections"("clinic_id", "id") ON DELETE RESTRICT;
ALTER TABLE "reminder_records" ADD CONSTRAINT "reminder_records_appointment_tenant_fkey" FOREIGN KEY ("clinic_id", "appointment_id") REFERENCES "appointments"("clinic_id", "id") ON DELETE CASCADE;
