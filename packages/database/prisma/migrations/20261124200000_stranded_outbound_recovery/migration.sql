-- The global recovery worker scans only unresolved SENDING attempts. Keep
-- historical delivery rows out of that scan; no status or payload is changed.
-- Review table size and index-build locking before an approved deployment.
CREATE INDEX "messages_stranded_send_recovery_idx"
  ON "messages" ("outbound_send_started_at", "id")
  WHERE "direction" = 'OUTBOUND'::"MessageDirection"
    AND "status" = 'QUEUED'::"MessageStatus"
    AND "outbound_send_state" = 'SENDING'::"OutboundSendState"
    AND "provider_message_id" IS NULL;
