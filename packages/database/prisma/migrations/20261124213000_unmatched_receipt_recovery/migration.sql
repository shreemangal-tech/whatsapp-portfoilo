-- Bounded, cursor-paged recovery only revisits receipts that became unmatched.
-- No payload/status changes. Review index-build locking before deployment.
CREATE INDEX "webhook_events_unmatched_receipt_recovery_idx"
  ON "webhook_events" ("received_at", "id")
  WHERE "provider" = 'META'
    AND "processing_status" = 'FAILED'::"WebhookProcessingStatus"
    AND "error" = 'OUTBOUND_MESSAGE_NOT_FOUND';
