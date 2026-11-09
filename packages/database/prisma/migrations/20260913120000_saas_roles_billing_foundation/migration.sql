-- Additive SaaS identity, role, permission, plan, subscription, and offline-payment foundation.
-- Legacy ADMIN remains temporarily available until explicit permissions are enforced in application code.

ALTER TYPE "UserStatus" ADD VALUE IF NOT EXISTS 'PENDING_VERIFICATION';
ALTER TYPE "ClinicRole" ADD VALUE IF NOT EXISTS 'DOCTOR';

CREATE TYPE "PlanBillingPeriod" AS ENUM ('MONTHLY', 'YEARLY');
CREATE TYPE "SubscriptionStatus" AS ENUM ('ACTIVE', 'PAYMENT_DUE', 'GRACE_PERIOD', 'SUSPENDED', 'CANCELLED');
CREATE TYPE "PaymentMethod" AS ENUM ('UPI', 'BANK_TRANSFER', 'CASH', 'CHEQUE', 'OTHER');

ALTER TABLE "users"
  ALTER COLUMN "email" DROP NOT NULL,
  ADD COLUMN "email_verified_at" TIMESTAMPTZ(3),
  ADD COLUMN "login_id" TEXT,
  ADD COLUMN "must_change_password" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "users"
  ADD CONSTRAINT "users_identity_required" CHECK ("email" IS NOT NULL OR "login_id" IS NOT NULL);

CREATE UNIQUE INDEX "users_login_id_key" ON "users"("login_id");

ALTER TABLE "clinic_users"
  ADD CONSTRAINT "clinic_users_clinic_id_id_key" UNIQUE ("clinic_id", "id");

ALTER TABLE "doctors" ADD COLUMN "user_id" UUID;

CREATE UNIQUE INDEX "doctors_clinic_id_user_id_key" ON "doctors"("clinic_id", "user_id");

CREATE TABLE "email_verification_tokens" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "token_hash" CHAR(64) NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "used_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "email_verification_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "email_verification_tokens_token_hash_key" ON "email_verification_tokens"("token_hash");
CREATE INDEX "email_verification_tokens_user_id_expires_at_idx" ON "email_verification_tokens"("user_id", "expires_at");

CREATE TABLE "staff_permissions" (
  "id" UUID NOT NULL,
  "clinic_id" UUID NOT NULL,
  "clinic_user_id" UUID NOT NULL,
  "permission_key" TEXT NOT NULL,
  "allowed" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "staff_permissions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "staff_permissions_key_not_empty" CHECK (length(btrim("permission_key")) > 0)
);

CREATE UNIQUE INDEX "staff_permissions_clinic_user_id_permission_key_key" ON "staff_permissions"("clinic_user_id", "permission_key");
CREATE INDEX "staff_permissions_clinic_id_clinic_user_id_idx" ON "staff_permissions"("clinic_id", "clinic_user_id");

CREATE TABLE "plans" (
  "id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "description" TEXT,
  "price_minor" INTEGER NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "billing_period" "PlanBillingPeriod" NOT NULL DEFAULT 'MONTHLY',
  "doctor_limit" INTEGER NOT NULL,
  "receptionist_limit" INTEGER NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "plans_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "plans_price_nonnegative" CHECK ("price_minor" >= 0),
  CONSTRAINT "plans_doctor_limit_nonnegative" CHECK ("doctor_limit" >= 0),
  CONSTRAINT "plans_receptionist_limit_nonnegative" CHECK ("receptionist_limit" >= 0),
  CONSTRAINT "plans_code_not_empty" CHECK (length(btrim("code")) > 0)
);

CREATE UNIQUE INDEX "plans_code_key" ON "plans"("code");
CREATE INDEX "plans_is_active_idx" ON "plans"("is_active");

CREATE TABLE "plan_features" (
  "plan_id" UUID NOT NULL,
  "feature_key" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "plan_features_pkey" PRIMARY KEY ("plan_id", "feature_key"),
  CONSTRAINT "plan_features_key_not_empty" CHECK (length(btrim("feature_key")) > 0)
);

CREATE INDEX "plan_features_feature_key_enabled_idx" ON "plan_features"("feature_key", "enabled");

CREATE TABLE "clinic_subscriptions" (
  "id" UUID NOT NULL,
  "clinic_id" UUID NOT NULL,
  "plan_id" UUID NOT NULL,
  "agreed_price_minor" INTEGER NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "starts_at" TIMESTAMPTZ(3) NOT NULL,
  "ends_at" TIMESTAMPTZ(3) NOT NULL,
  "status" "SubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
  "doctor_limit_override" INTEGER,
  "receptionist_limit_override" INTEGER,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "clinic_subscriptions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "clinic_subscriptions_price_nonnegative" CHECK ("agreed_price_minor" >= 0),
  CONSTRAINT "clinic_subscriptions_period_valid" CHECK ("ends_at" > "starts_at"),
  CONSTRAINT "clinic_subscriptions_doctor_override_nonnegative" CHECK ("doctor_limit_override" IS NULL OR "doctor_limit_override" >= 0),
  CONSTRAINT "clinic_subscriptions_receptionist_override_nonnegative" CHECK ("receptionist_limit_override" IS NULL OR "receptionist_limit_override" >= 0)
);

CREATE UNIQUE INDEX "clinic_subscriptions_clinic_id_key" ON "clinic_subscriptions"("clinic_id");
CREATE UNIQUE INDEX "clinic_subscriptions_clinic_id_id_key" ON "clinic_subscriptions"("clinic_id", "id");
CREATE INDEX "clinic_subscriptions_plan_id_status_idx" ON "clinic_subscriptions"("plan_id", "status");
CREATE INDEX "clinic_subscriptions_status_ends_at_idx" ON "clinic_subscriptions"("status", "ends_at");

CREATE TABLE "payments" (
  "id" UUID NOT NULL,
  "clinic_id" UUID NOT NULL,
  "subscription_id" UUID,
  "amount_minor" INTEGER NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "method" "PaymentMethod" NOT NULL,
  "paid_at" TIMESTAMPTZ(3) NOT NULL,
  "period_from" DATE NOT NULL,
  "period_to" DATE NOT NULL,
  "reference" TEXT,
  "notes" TEXT,
  "recorded_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payments_amount_positive" CHECK ("amount_minor" > 0),
  CONSTRAINT "payments_period_valid" CHECK ("period_to" >= "period_from")
);

CREATE INDEX "payments_clinic_id_paid_at_idx" ON "payments"("clinic_id", "paid_at");
CREATE INDEX "payments_clinic_id_subscription_id_idx" ON "payments"("clinic_id", "subscription_id");
CREATE INDEX "payments_recorded_by_user_id_idx" ON "payments"("recorded_by_user_id");

ALTER TABLE "email_verification_tokens"
  ADD CONSTRAINT "email_verification_tokens_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "staff_permissions"
  ADD CONSTRAINT "staff_permissions_clinic_id_fkey"
  FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "staff_permissions_membership_tenant_fkey"
  FOREIGN KEY ("clinic_id", "clinic_user_id") REFERENCES "clinic_users"("clinic_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "doctors"
  ADD CONSTRAINT "doctors_user_membership_tenant_fkey"
  FOREIGN KEY ("clinic_id", "user_id") REFERENCES "clinic_users"("clinic_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "plan_features"
  ADD CONSTRAINT "plan_features_plan_id_fkey"
  FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "clinic_subscriptions"
  ADD CONSTRAINT "clinic_subscriptions_clinic_id_fkey"
  FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "clinic_subscriptions_plan_id_fkey"
  FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_clinic_id_fkey"
  FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "payments_subscription_tenant_fkey"
  FOREIGN KEY ("clinic_id", "subscription_id") REFERENCES "clinic_subscriptions"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "payments_recorded_by_user_id_fkey"
  FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
