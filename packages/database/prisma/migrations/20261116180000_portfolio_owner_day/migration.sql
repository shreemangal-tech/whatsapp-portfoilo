ALTER TABLE "portfolio_meetings"
    ADD COLUMN "customer_email" TEXT,
    ADD COLUMN "purpose" TEXT;

CREATE TABLE "portfolio_tasks" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "title" TEXT NOT NULL,
    "local_time" TEXT,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portfolio_tasks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "portfolio_tasks_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "portfolio_tasks_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "portfolio_tasks_clinic_id_owner_id_day_idx"
    ON "portfolio_tasks"("clinic_id", "owner_id", "day");
