-- Finite estimates replace the all-day unmetered-attempt latch.
-- Existing unknown-provider attempts receive a finite conservative estimate.
ALTER TABLE portfolio_ai_reply_attempts
  ADD COLUMN reserved_prompt_tokens INTEGER NOT NULL DEFAULT 12000,
  ADD COLUMN reserved_cost_micros INTEGER NOT NULL DEFAULT 150000;
ALTER TABLE portfolio_ai_reply_attempts
  ADD CONSTRAINT portfolio_ai_reply_attempts_estimate_check
  CHECK (reserved_prompt_tokens >= 0 AND reserved_cost_micros >= 0);

-- Preserve the existing opt-in boundary for enabled tenants on migration.
ALTER TABLE portfolio_assistants
  ADD COLUMN lead_analysis_enabled_at TIMESTAMPTZ(3);
UPDATE portfolio_assistants
SET lead_analysis_enabled_at = updated_at
WHERE ai_enabled AND lead_analysis_enabled;

-- Centralized epoch transition also covers administrative and direct DB writers.
CREATE FUNCTION portfolio_lead_opt_in_epoch() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (NEW.ai_enabled AND NEW.lead_analysis_enabled) THEN
    NEW.lead_analysis_enabled_at := NULL;
  ELSIF TG_OP = 'INSERT' THEN
    NEW.lead_analysis_enabled_at := clock_timestamp();
  ELSIF NOT (OLD.ai_enabled AND OLD.lead_analysis_enabled) OR OLD.lead_analysis_enabled_at IS NULL THEN
    NEW.lead_analysis_enabled_at := clock_timestamp();
  ELSE
    NEW.lead_analysis_enabled_at := OLD.lead_analysis_enabled_at;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER portfolio_lead_opt_in_epoch_trigger
BEFORE INSERT OR UPDATE ON portfolio_assistants
FOR EACH ROW EXECUTE FUNCTION portfolio_lead_opt_in_epoch();
