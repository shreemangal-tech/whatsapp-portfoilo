ALTER TABLE business_plans
  ADD COLUMN ai_daily_reply_limit INTEGER
    CHECK (ai_daily_reply_limit BETWEEN 0 AND 10000);

ALTER TABLE portfolio_ai_reply_attempts
  ADD COLUMN provider_calls INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN metered_calls INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN prompt_tokens INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN completion_tokens INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN cost_reported_calls INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN provider_cost_credits DECIMAL(18, 9) NOT NULL DEFAULT 0;
