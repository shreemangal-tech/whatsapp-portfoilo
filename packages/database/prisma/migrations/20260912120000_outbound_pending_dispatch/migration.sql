CREATE INDEX "messages_direction_status_outbound_send_state_created_at_idx"
  ON "messages"("direction", "status", "outbound_send_state", "created_at");
