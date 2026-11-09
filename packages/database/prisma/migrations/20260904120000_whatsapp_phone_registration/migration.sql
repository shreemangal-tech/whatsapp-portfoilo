CREATE TYPE "PhoneRegistrationStatus" AS ENUM (
  'NOT_REGISTERED',
  'PENDING',
  'REGISTERED',
  'ERROR'
);

ALTER TABLE "whatsapp_connections"
  ADD COLUMN "phone_registration_status" "PhoneRegistrationStatus" NOT NULL DEFAULT 'NOT_REGISTERED',
  ADD COLUMN "signup_attempt_id" UUID,
  ADD COLUMN "registration_pin_ciphertext" TEXT,
  ADD COLUMN "phone_registered_at" TIMESTAMPTZ(3);

-- Existing connections predate the required Cloud API registration proof and
-- must be re-completed before they can truthfully be reported as connected.
-- Mark them as explicitly recoverable so Provider Workspace offers Embedded
-- Signup again instead of leaving them in an unactionable pending state.
UPDATE "whatsapp_connections"
SET "connection_status" = 'ERROR',
    "last_error_code" = 'PHONE_REGISTRATION_REQUIRED',
    "last_error_at" = NOW()
WHERE "connection_status" = 'CONNECTED';
