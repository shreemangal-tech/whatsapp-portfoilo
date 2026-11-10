ALTER TABLE "users" ADD COLUMN "business_signup_at" TIMESTAMPTZ(3);
ALTER TABLE "clinics" ADD COLUMN "business_workspace" BOOLEAN NOT NULL DEFAULT FALSE;
