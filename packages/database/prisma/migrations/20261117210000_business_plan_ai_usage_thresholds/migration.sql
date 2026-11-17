ALTER TABLE business_plans
ADD COLUMN ai_daily_prompt_token_threshold INTEGER
CHECK (ai_daily_prompt_token_threshold >= 0),
ADD COLUMN ai_daily_cost_threshold_micros INTEGER
CHECK (ai_daily_cost_threshold_micros >= 0);
