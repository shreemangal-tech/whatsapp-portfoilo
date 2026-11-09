ALTER TABLE "payments"
ADD COLUMN "idempotency_key" UUID;

UPDATE "payments"
SET "idempotency_key" = "id"::uuid
WHERE "idempotency_key" IS NULL;

ALTER TABLE "payments"
ALTER COLUMN "idempotency_key" SET NOT NULL;

CREATE UNIQUE INDEX "payments_clinic_id_idempotency_key_key"
ON "payments"("clinic_id", "idempotency_key");
