-- P2 expansion only. No changes to phone identifiers, webhook or legacy status.
CREATE TABLE "portfolio_objective_evidence" (
  "id" UUID NOT NULL PRIMARY KEY,
  "clinic_id" UUID NOT NULL, "contact_id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL, "source_turn_id" UUID NOT NULL,
  "source_message_id" UUID NOT NULL, "source_span_id" TEXT NOT NULL,
  "inquiry_id" UUID NOT NULL,
  "start_utf16" INTEGER NOT NULL, "end_utf16" INTEGER NOT NULL,
  "observed_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "objective_evidence_offsets_check" CHECK ("start_utf16" >= 0 AND "end_utf16" > "start_utf16"),
  CONSTRAINT "objective_evidence_inquiry_fkey" FOREIGN KEY ("clinic_id","contact_id","inquiry_id")
    REFERENCES "portfolio_inquiries" ("clinic_id","contact_id","id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "objective_evidence_turn_fkey" FOREIGN KEY ("clinic_id","conversation_id","contact_id","source_turn_id")
    REFERENCES "conversation_turns" ("clinic_id","conversation_id","contact_id","id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "objective_evidence_input_fkey" FOREIGN KEY ("clinic_id","conversation_id","source_turn_id","source_message_id")
    REFERENCES "conversation_turn_inputs" ("clinic_id","conversation_id","turn_id","message_id") ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX "objective_evidence_source_key" ON "portfolio_objective_evidence" ("clinic_id","source_turn_id","source_span_id");
CREATE INDEX "objective_evidence_inquiry_idx" ON "portfolio_objective_evidence" ("clinic_id","contact_id","inquiry_id","observed_at");
