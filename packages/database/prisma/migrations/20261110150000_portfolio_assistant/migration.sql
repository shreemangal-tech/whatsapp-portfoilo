-- Owner-controlled business FAQs and configurable WhatsApp menu options.
-- Additive and tenant-scoped; legacy clinic automations are unaffected.
CREATE TABLE "portfolio_assistants" (
  "clinic_id" UUID NOT NULL,
  "welcome_text" TEXT NOT NULL,
  "fallback_text" TEXT NOT NULL,
  "items_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "portfolio_assistants_pkey" PRIMARY KEY ("clinic_id")
);

ALTER TABLE "portfolio_assistants"
  ADD CONSTRAINT "portfolio_assistants_clinic_id_fkey"
  FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
