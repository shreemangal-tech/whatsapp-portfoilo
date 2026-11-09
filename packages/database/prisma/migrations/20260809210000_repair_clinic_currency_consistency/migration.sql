-- Repair the commonly mistyped India currency code before stricter ISO 4217
-- validation is applied by the application.
UPDATE "clinics"
SET "currency" = 'INR'
WHERE "currency" = 'IND';

-- Clinic currency is the source of truth for current doctor and service fees.
-- Appointment currency remains a historical booking snapshot.
UPDATE "doctors" AS doctor
SET "currency" = clinic."currency"
FROM "clinics" AS clinic
WHERE doctor."clinic_id" = clinic."id"
  AND doctor."currency" <> clinic."currency";

UPDATE "services" AS service
SET "currency" = clinic."currency"
FROM "clinics" AS clinic
WHERE service."clinic_id" = clinic."id"
  AND service."currency" <> clinic."currency";

-- IND is not an ISO 4217 code. Correct only that invalid historical snapshot;
-- valid appointment currencies intentionally stay unchanged.
UPDATE "appointments"
SET "currency" = 'INR'
WHERE "currency" = 'IND';
