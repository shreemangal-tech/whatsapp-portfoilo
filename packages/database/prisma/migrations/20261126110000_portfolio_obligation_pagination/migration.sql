CREATE INDEX "response_obligations_conversation_page_idx"
ON "response_obligations" ("clinic_id", "conversation_id", "created_at" DESC, "id" DESC);
