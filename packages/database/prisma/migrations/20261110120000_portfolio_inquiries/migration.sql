-- Phase 5: additive tenant-scoped inquiries; existing conversations remain untouched.
CREATE TABLE portfolio_inquiries (
  id UUID PRIMARY KEY,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  customer_phone TEXT NOT NULL,
  customer_name TEXT,
  subject TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'NEW'
    CHECK (status IN ('NEW', 'FOLLOW_UP', 'WON', 'LOST')),
  notes TEXT NOT NULL DEFAULT '',
  last_message_at TIMESTAMPTZ(3),
  source_message_id TEXT,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  CONSTRAINT portfolio_inquiries_customer_unique UNIQUE (clinic_id, customer_phone),
  CONSTRAINT portfolio_inquiries_source_unique UNIQUE (clinic_id, source_message_id)
);
CREATE INDEX portfolio_inquiries_clinic_status_updated_idx
  ON portfolio_inquiries (clinic_id, status, updated_at DESC);
