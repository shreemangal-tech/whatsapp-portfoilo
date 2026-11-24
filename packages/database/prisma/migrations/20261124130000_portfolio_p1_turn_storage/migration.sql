-- P1 storage-only expansion. No existing message assignment or backfill.
-- Apply first to a disposable production-shaped database, never directly to production.
CREATE UNIQUE INDEX "conversations_turn_scope_key"
  ON "conversations" ("clinic_id", "id", "patient_id");
CREATE UNIQUE INDEX "messages_turn_scope_key"
  ON "messages" ("clinic_id", "conversation_id", "id", "direction");

CREATE TABLE "conversation_turns" (
  "id" UUID NOT NULL,
  "clinic_id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL,
  "contact_id" UUID NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "terminal_reason" TEXT,
  "lease_owner" TEXT,
  "lease_expires_at" TIMESTAMPTZ(3),
  "lease_fence" BIGINT NOT NULL DEFAULT 0,
  "observed_revisions" JSONB,
  "segments" JSONB,
  "frozen_reply_plan" JSONB,
  "replan_count" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "conversation_turns_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "conversation_turns_status_check" CHECK
    ("status" IN ('PENDING', 'CLAIMED', 'COMMITTED', 'COMPLETED', 'DEFERRED', 'SUPERSEDED', 'FAILED')),
  CONSTRAINT "conversation_turns_lease_check" CHECK (
    ("status" = 'CLAIMED' AND "lease_owner" IS NOT NULL
      AND length("lease_owner") > 0 AND "lease_expires_at" IS NOT NULL AND "lease_fence" > 0)
    OR ("status" <> 'CLAIMED' AND "lease_owner" IS NULL AND "lease_expires_at" IS NULL)
  ),
  CONSTRAINT "conversation_turns_counters_check" CHECK ("lease_fence" >= 0 AND "replan_count" >= 0),
  CONSTRAINT "conversation_turns_terminal_check" CHECK (
    "status" NOT IN ('DEFERRED', 'SUPERSEDED', 'FAILED')
    OR ("terminal_reason" IS NOT NULL AND length("terminal_reason") > 0)
  ),
  CONSTRAINT "conversation_turns_conversation_fkey"
    FOREIGN KEY ("clinic_id", "conversation_id", "contact_id")
    REFERENCES "conversations" ("clinic_id", "id", "patient_id")
    ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX "conversation_turns_scope_key"
  ON "conversation_turns" ("clinic_id", "conversation_id", "id");
-- One mutating claim per lane, including an expired claim until safely reclaimed.
CREATE UNIQUE INDEX "conversation_turns_one_claim_per_lane"
  ON "conversation_turns" ("clinic_id", "conversation_id")
  WHERE "status" = 'CLAIMED';
CREATE INDEX "conversation_turns_recovery_idx"
  ON "conversation_turns" ("status", "lease_expires_at", "created_at");
CREATE INDEX "conversation_turns_lane_idx"
  ON "conversation_turns" ("clinic_id", "conversation_id", "created_at");

CREATE TABLE "conversation_turn_inputs" (
  "clinic_id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL,
  "turn_id" UUID NOT NULL,
  "message_id" UUID NOT NULL,
  "direction" "MessageDirection" NOT NULL DEFAULT 'INBOUND',
  "position" INTEGER NOT NULL,
  CONSTRAINT "conversation_turn_inputs_pkey" PRIMARY KEY ("clinic_id", "message_id"),
  CONSTRAINT "conversation_turn_inputs_inbound_check" CHECK ("direction" = 'INBOUND'),
  CONSTRAINT "conversation_turn_inputs_position_check" CHECK ("position" >= 0),
  CONSTRAINT "conversation_turn_inputs_turn_fkey"
    FOREIGN KEY ("clinic_id", "conversation_id", "turn_id")
    REFERENCES "conversation_turns" ("clinic_id", "conversation_id", "id")
    ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "conversation_turn_inputs_message_fkey"
    FOREIGN KEY ("clinic_id", "conversation_id", "message_id", "direction")
    REFERENCES "messages" ("clinic_id", "conversation_id", "id", "direction")
    ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX "conversation_turn_inputs_position_key"
  ON "conversation_turn_inputs" ("clinic_id", "conversation_id", "turn_id", "position");
