ALTER TABLE portfolio_ai_reply_attempts ADD COLUMN turn_id uuid, ADD COLUMN burst_exempt boolean NOT NULL DEFAULT false;
