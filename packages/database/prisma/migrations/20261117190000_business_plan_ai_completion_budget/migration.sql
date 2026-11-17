ALTER TABLE business_plans
ADD COLUMN ai_daily_completion_token_limit INTEGER
CHECK (ai_daily_completion_token_limit >= 0);
