CREATE TYPE "PlatformRole" AS ENUM ('PLATFORM_OWNER');

ALTER TABLE "users" ADD COLUMN "platform_role" "PlatformRole";

CREATE TABLE "whatsapp_onboarding_sessions" (
  "id" UUID NOT NULL,
  "clinic_id" UUID NOT NULL,
  "created_by_user_id" UUID NOT NULL,
  "state_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "used_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "whatsapp_onboarding_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "whatsapp_onboarding_sessions_clinic_id_fkey"
    FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "whatsapp_onboarding_sessions_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "whatsapp_onboarding_sessions_state_hash_key"
  ON "whatsapp_onboarding_sessions"("state_hash");
CREATE INDEX "whatsapp_onboarding_sessions_clinic_id_expires_at_idx"
  ON "whatsapp_onboarding_sessions"("clinic_id", "expires_at");

CREATE TABLE "whatsapp_platform_state" (
  "provider" TEXT NOT NULL,
  "callback_verified_at" TIMESTAMPTZ(3),
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "whatsapp_platform_state_pkey" PRIMARY KEY ("provider")
);
