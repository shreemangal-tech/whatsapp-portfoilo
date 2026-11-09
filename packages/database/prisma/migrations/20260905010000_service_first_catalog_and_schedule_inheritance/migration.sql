CREATE TYPE "DoctorScheduleMode" AS ENUM ('INHERIT_CLINIC', 'CUSTOM');

CREATE TABLE "specializations" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "aliases" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "category" TEXT NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "specializations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "specializations_is_active_category_name_idx"
  ON "specializations"("is_active", "category", "name");

INSERT INTO "specializations" ("id", "name", "aliases", "category") VALUES
  ('general-medicine', 'General Physician / General Medicine', ARRAY['General Physician','General Practice'], 'Medicine'),
  ('family-medicine', 'Family Medicine', ARRAY['Family Physician'], 'Medicine'),
  ('internal-medicine', 'Internal Medicine', ARRAY['Internist'], 'Medicine'),
  ('pediatrics', 'Pediatrics', ARRAY['Pediatrician'], 'Medicine'),
  ('obstetrics-gynecology', 'Obstetrics & Gynecology', ARRAY['OBGYN','Gynecology','Gynaecology'], 'Women''s Health'),
  ('dermatology', 'Dermatology', ARRAY['Dermatologist','Derma','Skin specialist'], 'Medicine'),
  ('orthopedics', 'Orthopedics', ARRAY['Orthopedic','Orthopaedics','Orthopedist'], 'Surgery'),
  ('ent', 'ENT', ARRAY['Otolaryngology','Ear nose throat'], 'Surgery'),
  ('ophthalmology', 'Ophthalmology', ARRAY['Eye specialist'], 'Surgery'),
  ('cardiology', 'Cardiology', ARRAY['Cardiologist','Heart specialist'], 'Medicine'),
  ('neurology', 'Neurology', ARRAY['Neurologist'], 'Medicine'),
  ('psychiatry', 'Psychiatry', ARRAY['Psychiatrist'], 'Mental Health'),
  ('pulmonology', 'Pulmonology', ARRAY['Chest physician'], 'Medicine'),
  ('gastroenterology', 'Gastroenterology', ARRAY['Gastroenterologist'], 'Medicine'),
  ('nephrology', 'Nephrology', ARRAY['Kidney specialist'], 'Medicine'),
  ('endocrinology', 'Endocrinology', ARRAY['Endocrinologist'], 'Medicine'),
  ('diabetology', 'Diabetology', ARRAY['Diabetologist'], 'Medicine'),
  ('urology', 'Urology', ARRAY['Urologist'], 'Surgery'),
  ('general-surgery', 'General Surgery', ARRAY['General Surgeon'], 'Surgery'),
  ('dentistry', 'Dentistry', ARRAY['Dentist','Dental'], 'Dental'),
  ('other', 'Other / Not listed', ARRAY[]::TEXT[], 'Other');

ALTER TABLE "doctors"
  ADD COLUMN "specialization_id" TEXT,
  ADD COLUMN "specialization_custom" TEXT,
  ADD COLUMN "schedule_mode" "DoctorScheduleMode";

UPDATE "doctors" SET "schedule_mode" = 'CUSTOM';

UPDATE "doctors" d
SET "specialization_id" = s."id"
FROM "specializations" s
WHERE d."specialization" IS NOT NULL
  AND (
    lower(trim(d."specialization")) = lower(s."name")
    OR EXISTS (
      SELECT 1 FROM unnest(s."aliases") alias
      WHERE lower(trim(d."specialization")) = lower(alias)
    )
  );

UPDATE "doctors"
SET "specialization_id" = 'other',
    "specialization_custom" = "specialization"
WHERE "specialization" IS NOT NULL AND "specialization_id" IS NULL;

ALTER TABLE "doctors"
  ALTER COLUMN "schedule_mode" SET DEFAULT 'INHERIT_CLINIC',
  ALTER COLUMN "schedule_mode" SET NOT NULL,
  ADD CONSTRAINT "doctors_specialization_id_fkey"
    FOREIGN KEY ("specialization_id") REFERENCES "specializations"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "doctors_specialization_id_idx" ON "doctors"("specialization_id");

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "services"
    GROUP BY "clinic_id", lower(trim("name"))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'CASE_INSENSITIVE_SERVICE_NAME_DUPLICATES_REQUIRE_REVIEW';
  END IF;
END $$;

CREATE UNIQUE INDEX "services_clinic_id_name_ci_key"
  ON "services"("clinic_id", lower(trim("name")));
