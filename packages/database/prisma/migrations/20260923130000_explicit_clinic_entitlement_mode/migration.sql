CREATE TYPE "ClinicEntitlementMode" AS ENUM ('RESTRICTED', 'LEGACY_FULL_ACCESS');

ALTER TABLE "clinics"
ADD COLUMN "entitlement_mode" "ClinicEntitlementMode" NOT NULL DEFAULT 'RESTRICTED';

-- Clinics present before this migration are the only compatibility cohort.
-- New clinics inherit RESTRICTED and must receive a trial or paid subscription.
UPDATE "clinics"
SET "entitlement_mode" = 'LEGACY_FULL_ACCESS';
