ALTER TABLE "clinics" ADD COLUMN "portfolio_activated_at" TIMESTAMPTZ(3);

-- Preserve the previous portfolio routing predicate for existing tenants.
UPDATE "clinics" AS clinic
SET "portfolio_activated_at" = NOW()
WHERE EXISTS (SELECT 1 FROM "portfolio_profiles" WHERE "clinic_id" = clinic."id")
   OR EXISTS (SELECT 1 FROM "portfolio_calendars" WHERE "clinic_id" = clinic."id");

-- The original check predates the generic business categories in the contract.
ALTER TABLE "portfolio_profiles"
  DROP CONSTRAINT "portfolio_profiles_category_check",
  ADD CONSTRAINT "portfolio_profiles_category_check" CHECK ("category" IN (
    'EXECUTIVE', 'CONSULTANT', 'SALON', 'FREELANCER', 'STARTUP', 'RETAIL',
    'ECOMMERCE', 'AGENCY', 'PROFESSIONAL', 'EDUCATION', 'HOSPITALITY', 'OTHER'
  ));
