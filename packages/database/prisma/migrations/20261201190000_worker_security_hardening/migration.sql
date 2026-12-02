-- Additive hot-path indexes and authenticated refresh reuse history.
CREATE TABLE "auth_refresh_token_rotations" (
  "session_id" UUID NOT NULL REFERENCES "auth_sessions"("id") ON DELETE CASCADE,
  "token_hash" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("session_id", "token_hash")
);

CREATE INDEX "portfolio_admissions_lane_state_idx" ON "portfolio_turn_admissions" ("clinic_id", "conversation_id", "state");
CREATE INDEX "portfolio_admissions_lane_turn_idx" ON "portfolio_turn_admissions" ("clinic_id", "conversation_id", "turn_id");
CREATE INDEX "conversation_turns_lane_status_idx" ON "conversation_turns" ("clinic_id", "conversation_id", "status");
CREATE INDEX "conversation_turns_contact_idx" ON "conversation_turns" ("clinic_id", "contact_id");
CREATE INDEX "response_obligations_lane_state_idx" ON "response_obligations" ("clinic_id", "conversation_id", "state");
CREATE INDEX "response_obligations_inquiry_idx" ON "response_obligations" ("clinic_id", "inquiry_id");
CREATE INDEX "reminder_records_status_schedule_idx" ON "reminder_records" ("status", "scheduled_for");
CREATE INDEX "messages_payload_retention_idx" ON "messages" ("updated_at") WHERE "provider_payload_json" IS NOT NULL;
CREATE INDEX "conversations_handoff_pending_idx" ON "conversations" ("clinic_id", "handoff_requested_at") WHERE "handoff_notified_at" IS NULL;

DO $$
DECLARE
  old_constraint text;
BEGIN
  SELECT conname INTO STRICT old_constraint
  FROM pg_constraint
  WHERE conrelid = 'portfolio_turn_admissions'::regclass
    AND confrelid = 'conversation_turns'::regclass
    AND contype = 'f';
  EXECUTE format('ALTER TABLE "portfolio_turn_admissions" DROP CONSTRAINT %I', old_constraint);
END $$;
ALTER TABLE "portfolio_turn_admissions"
  ADD CONSTRAINT "portfolio_turn_admissions_turn_fkey"
  FOREIGN KEY ("clinic_id", "conversation_id", "turn_id")
  REFERENCES "conversation_turns"("clinic_id", "conversation_id", "id")
  ON DELETE CASCADE ON UPDATE NO ACTION;
