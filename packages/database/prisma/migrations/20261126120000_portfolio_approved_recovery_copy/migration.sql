ALTER TABLE "portfolio_assistants"
 ADD COLUMN "recovery_version" INTEGER NOT NULL DEFAULT 0,
 ADD COLUMN "recovery_enabled" BOOLEAN NOT NULL DEFAULT FALSE,
 ADD COLUMN "recovery_text" VARCHAR(500),
 ADD COLUMN "recovery_approved_at" TIMESTAMPTZ(3),
 ADD COLUMN "recovery_approved_by_id" UUID,
 ADD CONSTRAINT "portfolio_assistants_recovery_approver_fkey" FOREIGN KEY ("recovery_approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
 ADD CONSTRAINT "portfolio_assistants_recovery_approval_check" CHECK (
   ("recovery_version" = 0 AND NOT "recovery_enabled" AND "recovery_text" IS NULL AND "recovery_approved_at" IS NULL)
   OR ("recovery_version" > 0 AND "recovery_text" IS NOT NULL AND char_length(btrim("recovery_text")) BETWEEN 1 AND 500 AND "recovery_approved_at" IS NOT NULL)
 );
