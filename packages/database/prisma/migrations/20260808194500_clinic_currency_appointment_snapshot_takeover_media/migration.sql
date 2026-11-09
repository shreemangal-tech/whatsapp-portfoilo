-- Clinic currency is the source of truth. Existing values are preserved by
-- selecting the clinic's most commonly configured service/doctor currency.
ALTER TABLE "clinics" ADD COLUMN "currency" CHAR(3);

UPDATE "clinics" AS clinic
SET "currency" = COALESCE(
  (
    SELECT service."currency"
    FROM "services" AS service
    WHERE service."clinic_id" = clinic."id"
    GROUP BY service."currency"
    ORDER BY COUNT(*) DESC, service."currency" ASC
    LIMIT 1
  ),
  (
    SELECT doctor."currency"
    FROM "doctors" AS doctor
    WHERE doctor."clinic_id" = clinic."id"
    GROUP BY doctor."currency"
    ORDER BY COUNT(*) DESC, doctor."currency" ASC
    LIMIT 1
  ),
  'USD'
);

ALTER TABLE "clinics" ALTER COLUMN "currency" SET NOT NULL;

-- Appointments keep the effective price that was confirmed at booking time.
ALTER TABLE "appointments"
  ADD COLUMN "fee_minor" INTEGER,
  ADD COLUMN "currency" CHAR(3);

UPDATE "appointments" AS appointment
SET
  "fee_minor" = COALESCE(
    (
      SELECT assignment."fee_override_minor"
      FROM "doctor_services" AS assignment
      WHERE assignment."doctor_id" = appointment."doctor_id"
        AND assignment."service_id" = appointment."service_id"
    ),
    (
      SELECT service."fee_minor"
      FROM "services" AS service
      WHERE service."id" = appointment."service_id"
    ),
    (
      SELECT doctor."consultation_fee_minor"
      FROM "doctors" AS doctor
      WHERE doctor."id" = appointment."doctor_id"
    )
  ),
  "currency" = (
    SELECT clinic."currency"
    FROM "clinics" AS clinic
    WHERE clinic."id" = appointment."clinic_id"
  );

ALTER TABLE "appointments"
  ALTER COLUMN "fee_minor" SET NOT NULL,
  ALTER COLUMN "currency" SET NOT NULL;

-- Current human-takeover ownership is persisted independently of assignment.
ALTER TABLE "conversations"
  ADD COLUMN "taken_over_by_user_id" UUID,
  ADD COLUMN "taken_over_at" TIMESTAMPTZ(3);

ALTER TABLE "conversations"
  ADD CONSTRAINT "conversations_taken_over_by_user_id_fkey"
  FOREIGN KEY ("taken_over_by_user_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "conversations_clinic_id_taken_over_by_user_id_idx"
  ON "conversations"("clinic_id", "taken_over_by_user_id");

ALTER TYPE "MessageType" ADD VALUE 'AUDIO' BEFORE 'LOCATION';
