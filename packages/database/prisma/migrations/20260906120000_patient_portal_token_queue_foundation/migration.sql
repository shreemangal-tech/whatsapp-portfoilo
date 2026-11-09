-- CreateEnum
-- Additive WP-PT-001 foundation. No historical tokens or portal grants are issued.
BEGIN;

CREATE TYPE "DoctorBookingMode" AS ENUM ('TIME_SLOT', 'TOKEN_QUEUE');

-- CreateEnum
CREATE TYPE "AppointmentBookingMode" AS ENUM ('TIME_SLOT', 'TOKEN_QUEUE');

-- CreateEnum
CREATE TYPE "TokenQueueSessionStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "TokenQueueEntryStatus" AS ENUM ('WAITING', 'CURRENT', 'COMPLETED', 'CANCELLED', 'NO_SHOW');

-- CreateEnum
CREATE TYPE "AppointmentPortalGrantStatus" AS ENUM ('ACTIVE', 'REVOKED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "PortalVerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "PortalAction" AS ENUM ('CANCEL', 'RESCHEDULE');

-- AlterTable
ALTER TABLE "doctors" ADD COLUMN     "booking_mode" "DoctorBookingMode" NOT NULL DEFAULT 'TIME_SLOT';

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "booking_mode" "AppointmentBookingMode" NOT NULL DEFAULT 'TIME_SLOT';

-- CreateTable
CREATE TABLE "token_queue_sessions" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "local_date" DATE NOT NULL,
    "timezone" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "next_token_number" INTEGER NOT NULL DEFAULT 1,
    "status" "TokenQueueSessionStatus" NOT NULL DEFAULT 'OPEN',
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "token_queue_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "token_queue_entries" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "queue_session_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "token_number" INTEGER NOT NULL,
    "status" "TokenQueueEntryStatus" NOT NULL DEFAULT 'WAITING',
    "called_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "token_queue_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointment_portal_grants" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "status" "AppointmentPortalGrantStatus" NOT NULL DEFAULT 'ACTIVE',
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "last_used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "appointment_portal_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointment_portal_sessions" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "grant_id" UUID NOT NULL,
    "session_token_hash" CHAR(64) NOT NULL,
    "csrf_token_hash" CHAR(64),
    "csrf_expires_at" TIMESTAMPTZ(3),
    "absolute_expires_at" TIMESTAMPTZ(3) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "step_up_verified_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "appointment_portal_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointment_portal_verification_challenges" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "portal_session_id" UUID NOT NULL,
    "code_digest" CHAR(64) NOT NULL,
    "status" "PortalVerificationStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "verified_at" TIMESTAMPTZ(3),
    "message_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointment_portal_verification_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointment_portal_action_intents" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "portal_session_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "action" "PortalAction" NOT NULL,
    "target_booking_mode" "AppointmentBookingMode",
    "target_start_at" TIMESTAMPTZ(3),
    "target_queue_session_id" UUID,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointment_portal_action_intents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointment_portal_idempotency_results" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "portal_session_id" UUID NOT NULL,
    "intent_id" UUID NOT NULL,
    "idempotency_key" UUID NOT NULL,
    "request_digest" CHAR(64) NOT NULL,
    "result_json" JSONB NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointment_portal_idempotency_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "token_queue_sessions_clinic_id_doctor_id_local_date_idx" ON "token_queue_sessions"("clinic_id", "doctor_id", "local_date");

-- CreateIndex
CREATE INDEX "token_queue_sessions_clinic_id_local_date_idx" ON "token_queue_sessions"("clinic_id", "local_date");

-- CreateIndex
CREATE UNIQUE INDEX "token_queue_sessions_clinic_id_id_key" ON "token_queue_sessions"("clinic_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "token_queue_sessions_clinic_id_doctor_id_starts_at_ends_at_key" ON "token_queue_sessions"("clinic_id", "doctor_id", "starts_at", "ends_at");

-- CreateIndex
CREATE UNIQUE INDEX "token_queue_entries_appointment_id_key" ON "token_queue_entries"("appointment_id");

-- CreateIndex
CREATE INDEX "token_queue_entries_clinic_id_queue_session_id_token_number_idx" ON "token_queue_entries"("clinic_id", "queue_session_id", "token_number");

-- CreateIndex
CREATE INDEX "token_queue_entries_clinic_id_status_idx" ON "token_queue_entries"("clinic_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "token_queue_entries_queue_session_id_token_number_key" ON "token_queue_entries"("queue_session_id", "token_number");

-- CreateIndex
CREATE UNIQUE INDEX "token_queue_entries_clinic_id_appointment_id_key" ON "token_queue_entries"("clinic_id", "appointment_id");

-- CreateIndex
CREATE UNIQUE INDEX "appointment_portal_grants_token_hash_key" ON "appointment_portal_grants"("token_hash");

-- CreateIndex
CREATE INDEX "appointment_portal_grants_clinic_id_appointment_id_idx" ON "appointment_portal_grants"("clinic_id", "appointment_id");

-- CreateIndex
CREATE INDEX "appointment_portal_grants_status_expires_at_idx" ON "appointment_portal_grants"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "appointment_portal_grants_clinic_id_id_appointment_id_key" ON "appointment_portal_grants"("clinic_id", "id", "appointment_id");

-- CreateIndex
CREATE UNIQUE INDEX "appointment_portal_sessions_session_token_hash_key" ON "appointment_portal_sessions"("session_token_hash");

-- CreateIndex
CREATE INDEX "appointment_portal_sessions_clinic_id_grant_id_idx" ON "appointment_portal_sessions"("clinic_id", "grant_id");

-- CreateIndex
CREATE INDEX "appointment_portal_sessions_absolute_expires_at_revoked_at_idx" ON "appointment_portal_sessions"("absolute_expires_at", "revoked_at");

-- CreateIndex
CREATE UNIQUE INDEX "appointment_portal_sessions_clinic_id_id_key" ON "appointment_portal_sessions"("clinic_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "appointment_portal_sessions_clinic_id_id_appointment_id_key" ON "appointment_portal_sessions"("clinic_id", "id", "appointment_id");

-- CreateIndex
CREATE INDEX "portal_challenges_session_status_idx" ON "appointment_portal_verification_challenges"("clinic_id", "portal_session_id", "status");

-- CreateIndex
CREATE INDEX "appointment_portal_verification_challenges_clinic_id_messag_idx" ON "appointment_portal_verification_challenges"("clinic_id", "message_id");

-- CreateIndex
CREATE INDEX "appointment_portal_verification_challenges_expires_at_statu_idx" ON "appointment_portal_verification_challenges"("expires_at", "status");

-- CreateIndex
CREATE INDEX "portal_intents_session_appointment_idx" ON "appointment_portal_action_intents"("clinic_id", "portal_session_id", "appointment_id");

-- CreateIndex
CREATE INDEX "appointment_portal_action_intents_clinic_id_target_queue_se_idx" ON "appointment_portal_action_intents"("clinic_id", "target_queue_session_id");

-- CreateIndex
CREATE INDEX "appointment_portal_action_intents_expires_at_used_at_idx" ON "appointment_portal_action_intents"("expires_at", "used_at");

-- CreateIndex
CREATE UNIQUE INDEX "portal_intents_session_id_key" ON "appointment_portal_action_intents"("clinic_id", "portal_session_id", "id");

-- CreateIndex
CREATE INDEX "portal_results_intent_idx" ON "appointment_portal_idempotency_results"("clinic_id", "portal_session_id", "intent_id");

-- CreateIndex
CREATE INDEX "appointment_portal_idempotency_results_expires_at_idx" ON "appointment_portal_idempotency_results"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "portal_results_session_key_unique" ON "appointment_portal_idempotency_results"("portal_session_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "token_queue_sessions" ADD CONSTRAINT "token_queue_sessions_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "token_queue_sessions" ADD CONSTRAINT "token_queue_sessions_clinic_id_doctor_id_fkey" FOREIGN KEY ("clinic_id", "doctor_id") REFERENCES "doctors"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "token_queue_entries" ADD CONSTRAINT "token_queue_entries_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "token_queue_entries" ADD CONSTRAINT "token_queue_entries_clinic_id_queue_session_id_fkey" FOREIGN KEY ("clinic_id", "queue_session_id") REFERENCES "token_queue_sessions"("clinic_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "token_queue_entries" ADD CONSTRAINT "token_queue_entries_clinic_id_appointment_id_fkey" FOREIGN KEY ("clinic_id", "appointment_id") REFERENCES "appointments"("clinic_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_portal_grants" ADD CONSTRAINT "appointment_portal_grants_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_portal_grants" ADD CONSTRAINT "appointment_portal_grants_clinic_id_appointment_id_fkey" FOREIGN KEY ("clinic_id", "appointment_id") REFERENCES "appointments"("clinic_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_portal_sessions" ADD CONSTRAINT "appointment_portal_sessions_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_portal_sessions" ADD CONSTRAINT "appointment_portal_sessions_clinic_id_grant_id_appointment_fkey" FOREIGN KEY ("clinic_id", "grant_id", "appointment_id") REFERENCES "appointment_portal_grants"("clinic_id", "id", "appointment_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_portal_verification_challenges" ADD CONSTRAINT "appointment_portal_verification_challenges_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_portal_verification_challenges" ADD CONSTRAINT "appointment_portal_verification_challenges_clinic_id_porta_fkey" FOREIGN KEY ("clinic_id", "portal_session_id") REFERENCES "appointment_portal_sessions"("clinic_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_portal_verification_challenges" ADD CONSTRAINT "appointment_portal_verification_challenges_clinic_id_messa_fkey" FOREIGN KEY ("clinic_id", "message_id") REFERENCES "messages"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_portal_action_intents" ADD CONSTRAINT "appointment_portal_action_intents_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_portal_action_intents" ADD CONSTRAINT "appointment_portal_action_intents_clinic_id_portal_session_fkey" FOREIGN KEY ("clinic_id", "portal_session_id", "appointment_id") REFERENCES "appointment_portal_sessions"("clinic_id", "id", "appointment_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_portal_action_intents" ADD CONSTRAINT "appointment_portal_action_intents_clinic_id_target_queue_s_fkey" FOREIGN KEY ("clinic_id", "target_queue_session_id") REFERENCES "token_queue_sessions"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_portal_idempotency_results" ADD CONSTRAINT "appointment_portal_idempotency_results_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_portal_idempotency_results" ADD CONSTRAINT "appointment_portal_idempotency_results_clinic_id_portal_se_fkey" FOREIGN KEY ("clinic_id", "portal_session_id", "intent_id") REFERENCES "appointment_portal_action_intents"("clinic_id", "portal_session_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Prisma does not represent these partial indexes and CHECK constraints.
CREATE UNIQUE INDEX "token_queue_one_current_per_session"
ON "token_queue_entries" ("queue_session_id") WHERE "status" = 'CURRENT';

CREATE UNIQUE INDEX "one_active_portal_grant_per_appointment"
ON "appointment_portal_grants" ("appointment_id") WHERE "status" = 'ACTIVE';

ALTER TABLE "token_queue_sessions"
  ADD CONSTRAINT "token_queue_session_range_check" CHECK ("ends_at" > "starts_at"),
  ADD CONSTRAINT "token_queue_next_number_check" CHECK ("next_token_number" > 0);
ALTER TABLE "token_queue_entries"
  ADD CONSTRAINT "token_queue_number_check" CHECK ("token_number" > 0);
ALTER TABLE "appointment_portal_grants"
  ADD CONSTRAINT "portal_grant_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "portal_grant_expiry_check" CHECK ("expires_at" > "created_at");
ALTER TABLE "appointment_portal_sessions"
  ADD CONSTRAINT "portal_session_hash_check" CHECK ("session_token_hash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "portal_session_csrf_check" CHECK (
    ("csrf_token_hash" IS NULL AND "csrf_expires_at" IS NULL) OR
    ("csrf_token_hash" IS NOT NULL AND "csrf_token_hash" ~ '^[0-9a-f]{64}$' AND "csrf_expires_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "portal_session_expiry_check" CHECK ("absolute_expires_at" > "created_at");
ALTER TABLE "appointment_portal_verification_challenges"
  ADD CONSTRAINT "portal_challenge_digest_check" CHECK ("code_digest" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "portal_challenge_attempts_check" CHECK ("attempts" BETWEEN 0 AND 5),
  ADD CONSTRAINT "portal_challenge_expiry_check" CHECK ("expires_at" > "created_at");
ALTER TABLE "appointment_portal_action_intents"
  ADD CONSTRAINT "portal_intent_expiry_check" CHECK ("expires_at" > "created_at"),
  ADD CONSTRAINT "portal_intent_target_check" CHECK (
    ("action" = 'CANCEL' AND "target_booking_mode" IS NULL AND "target_start_at" IS NULL AND "target_queue_session_id" IS NULL) OR
    ("action" = 'RESCHEDULE' AND "target_booking_mode" IS NOT NULL AND (
      ("target_booking_mode" = 'TIME_SLOT' AND "target_start_at" IS NOT NULL AND "target_queue_session_id" IS NULL) OR
      ("target_booking_mode" = 'TOKEN_QUEUE' AND "target_start_at" IS NULL AND "target_queue_session_id" IS NOT NULL)
    ))
  );
ALTER TABLE "appointment_portal_idempotency_results"
  ADD CONSTRAINT "portal_result_digest_check" CHECK ("request_digest" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "portal_result_object_check" CHECK (jsonb_typeof("result_json") = 'object'),
  ADD CONSTRAINT "portal_result_expiry_check" CHECK ("expires_at" > "created_at");

COMMIT;
