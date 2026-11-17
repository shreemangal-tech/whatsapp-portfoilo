ALTER TABLE portfolio_assistants
ADD COLUMN handoff_email_enabled BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE conversations
ADD COLUMN handoff_notified_at TIMESTAMPTZ(3),
ADD COLUMN handoff_email_attempt_at TIMESTAMPTZ(3);

CREATE INDEX conversations_pending_handoff_email_idx
ON conversations (handoff_requested_at)
WHERE mode = 'HUMAN' AND status = 'OPEN'
  AND taken_over_at IS NULL AND handoff_notified_at IS NULL
  AND handoff_reason IS NOT NULL;
