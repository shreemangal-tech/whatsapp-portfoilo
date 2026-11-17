CREATE TABLE portfolio_ai_reply_attempts (
    id UUID PRIMARY KEY,
    clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
    conversation_id UUID NOT NULL,
    created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TIMESTAMPTZ(3)
);

CREATE INDEX portfolio_ai_reply_attempts_clinic_created_idx
    ON portfolio_ai_reply_attempts (clinic_id, created_at);
