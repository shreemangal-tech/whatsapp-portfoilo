ALTER TABLE portfolio_ai_reply_attempts
  ADD COLUMN generation_duration_ms INTEGER,
  ADD COLUMN verification_duration_ms INTEGER,
  ADD COLUMN generation_outcome TEXT,
  ADD COLUMN verification_outcome TEXT,
  ADD COLUMN reply_outcome TEXT;
