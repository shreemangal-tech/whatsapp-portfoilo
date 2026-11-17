ALTER TABLE portfolio_assistants ADD COLUMN response_target_minutes INTEGER CHECK (response_target_minutes > 0);
ALTER TABLE conversations ADD COLUMN handoff_due_at TIMESTAMPTZ(3);
