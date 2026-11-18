-- Extend tenant-owned inquiry records without modifying existing owner notes or case statuses.
ALTER TABLE "portfolio_inquiries"
  ADD COLUMN "conversation_id" UUID,
  ADD COLUMN "source_kind" TEXT NOT NULL DEFAULT 'GUIDED',
  ADD COLUMN "ai_purpose" VARCHAR(500),
  ADD COLUMN "ai_summary" TEXT,
  ADD COLUMN "ai_next_action" VARCHAR(1000),
  ADD COLUMN "ai_urgency" VARCHAR(32),
  ADD COLUMN "ai_confidence" DOUBLE PRECISION,
  ADD COLUMN "ai_evidence_message_ids" JSONB,
  ADD COLUMN "ai_analyzed_at" TIMESTAMPTZ(3),
  ADD COLUMN "follow_up_at" TIMESTAMPTZ(3);

CREATE INDEX "portfolio_inquiries_follow_up_idx"
  ON "portfolio_inquiries"("clinic_id", "follow_up_at");
CREATE INDEX "portfolio_inquiries_conversation_idx"
  ON "portfolio_inquiries"("clinic_id", "conversation_id");

CREATE TABLE "portfolio_lead_analysis_cursors" (
  "clinic_id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL,
  "analyzed_through" TIMESTAMPTZ(3),
  "claimed_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "portfolio_lead_analysis_cursors_pkey" PRIMARY KEY ("clinic_id", "conversation_id"),
  CONSTRAINT "portfolio_lead_analysis_cursors_conversation_fkey"
    FOREIGN KEY ("clinic_id", "conversation_id")
    REFERENCES "conversations"("clinic_id", "id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "portfolio_lead_analysis_claimed_idx"
  ON "portfolio_lead_analysis_cursors"("claimed_at");

-- Lead intelligence is an independent owner opt-in, never implicit on AI replies.
ALTER TABLE "portfolio_assistants"
  ADD COLUMN "lead_analysis_enabled" BOOLEAN NOT NULL DEFAULT false;

-- Make incremental lead scanning efficient as WhatsApp conversation volume grows.
CREATE INDEX "conversations_last_inbound_leads_idx"
  ON "conversations"("last_inbound_at");
