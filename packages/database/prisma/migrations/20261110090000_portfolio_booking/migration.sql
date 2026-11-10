-- Additive portfolio tables. Existing clinic and appointment tables are untouched.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE portfolio_calendars (
  id UUID PRIMARY KEY,
  clinic_id UUID NOT NULL UNIQUE REFERENCES clinics(id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'OWNER_APPROVAL'
    CHECK (mode IN ('INSTANT', 'OWNER_APPROVAL', 'REQUEST_ONLY')),
  timezone TEXT NOT NULL,
  policy_json JSONB NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  UNIQUE (clinic_id, id)
);

CREATE TABLE portfolio_meetings (
  id UUID PRIMARY KEY,
  clinic_id UUID NOT NULL,
  calendar_id UUID NOT NULL,
  meeting_type_id UUID NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  starts_at TIMESTAMPTZ(3) NOT NULL,
  ends_at TIMESTAMPTZ(3) NOT NULL,
  reserved_starts_at TIMESTAMPTZ(3) NOT NULL,
  reserved_ends_at TIMESTAMPTZ(3) NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED')),
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  CONSTRAINT portfolio_meetings_calendar_fk
    FOREIGN KEY (clinic_id, calendar_id)
    REFERENCES portfolio_calendars(clinic_id, id) ON DELETE CASCADE,
  CONSTRAINT portfolio_meetings_valid_interval
    CHECK (starts_at < ends_at AND reserved_starts_at <= starts_at
      AND reserved_ends_at >= ends_at),
  CONSTRAINT portfolio_meetings_idempotent
    UNIQUE (clinic_id, idempotency_key),
  CONSTRAINT portfolio_meetings_no_confirmed_overlap
    EXCLUDE USING gist (
      calendar_id WITH =,
      tstzrange(reserved_starts_at, reserved_ends_at, '[)') WITH &&
    ) WHERE (status = 'CONFIRMED')
);

CREATE INDEX portfolio_meetings_clinic_start_idx
  ON portfolio_meetings(clinic_id, starts_at);
CREATE INDEX portfolio_meetings_clinic_status_start_idx
  ON portfolio_meetings(clinic_id, status, starts_at);
