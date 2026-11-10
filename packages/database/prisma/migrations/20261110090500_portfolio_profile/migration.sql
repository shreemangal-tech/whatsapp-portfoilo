CREATE TABLE portfolio_profiles (
  clinic_id UUID PRIMARY KEY REFERENCES clinics(id) ON DELETE CASCADE,
  owner_name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('EXECUTIVE', 'CONSULTANT', 'SALON', 'FREELANCER', 'OTHER')),
  description TEXT NOT NULL DEFAULT '',
  website TEXT,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);
