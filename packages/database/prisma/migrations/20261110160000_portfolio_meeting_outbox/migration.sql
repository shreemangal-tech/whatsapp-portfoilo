-- Durable business meeting status notices and 24h/1h reminders.
-- Additive; no change to existing clinic appointments or messaging behavior.
CREATE UNIQUE INDEX "portfolio_meetings_clinic_id_id_key"
  ON "portfolio_meetings" ("clinic_id", "id");

CREATE TABLE "portfolio_meeting_notices" (
  "id" UUID NOT NULL,
  "clinic_id" UUID NOT NULL,
  "meeting_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "scheduled_for" TIMESTAMPTZ(3) NOT NULL,
  "next_attempt_at" TIMESTAMPTZ(3) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "message_id" UUID,
  "last_error" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(),
  CONSTRAINT "portfolio_meeting_notices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "portfolio_meeting_notices_kind_check"
    CHECK ("kind" IN ('CONFIRMED', 'REJECTED', 'CANCELLED', 'DAY_BEFORE', 'HOUR_BEFORE')),
  CONSTRAINT "portfolio_meeting_notices_status_check"
    CHECK ("status" IN ('PENDING', 'QUEUED', 'SENT', 'FAILED', 'MANUAL_REQUIRED', 'CANCELLED')),
  CONSTRAINT "portfolio_meeting_notices_clinic_id_fkey"
    FOREIGN KEY ("clinic_id") REFERENCES "clinics" ("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "portfolio_meeting_notices_tenant_meeting_fkey"
    FOREIGN KEY ("clinic_id", "meeting_id")
    REFERENCES "portfolio_meetings" ("clinic_id", "id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "portfolio_meeting_notices_clinic_meeting_kind_key"
  ON "portfolio_meeting_notices" ("clinic_id", "meeting_id", "kind");
CREATE UNIQUE INDEX "portfolio_meeting_notices_message_id_key"
  ON "portfolio_meeting_notices" ("message_id");
CREATE INDEX "portfolio_meeting_notices_pending_idx"
  ON "portfolio_meeting_notices" ("status", "scheduled_for", "next_attempt_at");
CREATE INDEX "portfolio_meeting_notices_clinic_status_idx"
  ON "portfolio_meeting_notices" ("clinic_id", "status");
