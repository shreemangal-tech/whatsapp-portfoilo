CREATE TYPE "MailDeliveryStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

ALTER TABLE "email_verification_tokens"
ADD COLUMN "delivery_status" "MailDeliveryStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN "delivery_attempted_at" TIMESTAMPTZ(3),
ADD COLUMN "delivery_failure_code" VARCHAR(100);
