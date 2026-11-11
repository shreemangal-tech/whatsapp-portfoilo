-- Portfolio commerce is separate from legacy clinic plans and staff entitlements.
CREATE TABLE "business_plans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "price_minor" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "billing_period" "PlanBillingPeriod" NOT NULL DEFAULT 'MONTHLY',
    "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "business_plans_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "business_plans_code_key" ON "business_plans"("code");
CREATE INDEX "business_plans_is_active_idx" ON "business_plans"("is_active");

CREATE TABLE "business_subscriptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "business_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "agreed_price_minor" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "business_subscriptions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "business_subscriptions_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "business_subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "business_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "business_subscriptions_period_check" CHECK ("ends_at" > "starts_at"),
    CONSTRAINT "business_subscriptions_price_check" CHECK ("agreed_price_minor" >= 0)
);
CREATE UNIQUE INDEX "business_subscriptions_business_id_key" ON "business_subscriptions"("business_id");
CREATE UNIQUE INDEX "business_subscriptions_business_id_id_key" ON "business_subscriptions"("business_id", "id");
CREATE INDEX "business_subscriptions_plan_id_status_idx" ON "business_subscriptions"("plan_id", "status");
CREATE INDEX "business_subscriptions_status_ends_at_idx" ON "business_subscriptions"("status", "ends_at");

CREATE TABLE "business_payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "business_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "idempotency_key" UUID NOT NULL,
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
    CONSTRAINT "business_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "business_payments_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "business_payments_recorded_by_user_id_fkey" FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "business_payments_subscription_fkey" FOREIGN KEY ("business_id", "subscription_id") REFERENCES "business_subscriptions"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "business_payments_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "business_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "business_payments_period_check" CHECK ("period_to" >= "period_from"),
    CONSTRAINT "business_payments_amount_check" CHECK ("amount_minor" > 0)
);
CREATE UNIQUE INDEX "business_payments_business_id_idempotency_key_key" ON "business_payments"("business_id", "idempotency_key");
CREATE INDEX "business_payments_business_id_paid_at_idx" ON "business_payments"("business_id", "paid_at");
CREATE INDEX "business_payments_subscription_id_idx" ON "business_payments"("subscription_id");
CREATE INDEX "business_payments_plan_id_idx" ON "business_payments"("plan_id");
