-- Preserve existing inquiries; allow repeat customers to open a new case after closure.
ALTER TABLE portfolio_inquiries
  DROP CONSTRAINT IF EXISTS portfolio_inquiries_customer_unique;

CREATE INDEX portfolio_inquiries_customer_status_idx
  ON portfolio_inquiries (clinic_id, customer_phone, status);

ALTER TABLE portfolio_inquiries
  ADD CONSTRAINT portfolio_inquiries_tenant_id_unique UNIQUE (clinic_id, id);

CREATE TABLE portfolio_inquiry_events (
  id UUID PRIMARY KEY,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  inquiry_id UUID NOT NULL,
  source_message_id TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  received_at TIMESTAMPTZ(3) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  CONSTRAINT portfolio_inquiry_events_provider_unique
    UNIQUE (clinic_id, source_message_id),
  CONSTRAINT portfolio_inquiry_events_tenant_case_fk
    FOREIGN KEY (clinic_id, inquiry_id)
    REFERENCES portfolio_inquiries(clinic_id, id) ON DELETE CASCADE
);
CREATE INDEX portfolio_inquiry_events_case_time_idx
  ON portfolio_inquiry_events (clinic_id, inquiry_id, received_at);

-- Record historical first messages so webhook retries remain idempotent.
INSERT INTO portfolio_inquiry_events (
  id, clinic_id, inquiry_id, source_message_id, content, received_at
)
SELECT gen_random_uuid(), clinic_id, id, source_message_id, subject,
       COALESCE(last_message_at, created_at)
FROM portfolio_inquiries
WHERE source_message_id IS NOT NULL
ON CONFLICT (clinic_id, source_message_id) DO NOTHING;
