ALTER TABLE "response_obligations" ADD CONSTRAINT "response_obligations_envelope_scope_key" UNIQUE ("clinic_id", "conversation_id", "id");
CREATE TABLE "portfolio_turn_envelopes" (
 "clinic_id" UUID NOT NULL, "conversation_id" UUID NOT NULL, "turn_id" UUID NOT NULL, "message_id" UUID NOT NULL,
 "direction" "MessageDirection" NOT NULL DEFAULT 'OUTBOUND' CHECK ("direction" = 'OUTBOUND'),
 PRIMARY KEY ("clinic_id", "message_id"), UNIQUE ("clinic_id", "conversation_id", "message_id"),
 FOREIGN KEY ("clinic_id", "conversation_id", "turn_id") REFERENCES "conversation_turns"("clinic_id", "conversation_id", "id") ON DELETE CASCADE,
 FOREIGN KEY ("clinic_id", "conversation_id", "message_id", "direction") REFERENCES "messages"("clinic_id", "conversation_id", "id", "direction") ON DELETE CASCADE
);
CREATE INDEX "portfolio_turn_envelopes_clinic_id_turn_id_idx" ON "portfolio_turn_envelopes"("clinic_id", "turn_id");
CREATE TABLE "portfolio_obligation_envelopes" (
 "clinic_id" UUID NOT NULL, "conversation_id" UUID NOT NULL, "obligation_id" UUID NOT NULL, "message_id" UUID NOT NULL,
 PRIMARY KEY ("clinic_id", "obligation_id", "message_id"),
 FOREIGN KEY ("clinic_id", "conversation_id", "obligation_id") REFERENCES "response_obligations"("clinic_id", "conversation_id", "id") ON DELETE CASCADE,
 FOREIGN KEY ("clinic_id", "conversation_id", "message_id") REFERENCES "portfolio_turn_envelopes"("clinic_id", "conversation_id", "message_id") ON DELETE CASCADE
);
CREATE INDEX "portfolio_obligation_envelopes_clinic_id_message_id_idx" ON "portfolio_obligation_envelopes"("clinic_id", "message_id");
