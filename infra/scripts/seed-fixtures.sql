-- Seed test fixtures for WhatsApp Portfolio UI Audit
BEGIN;

-- 1. Unassigned verified owner (has no business workspace)
INSERT INTO users (id, name, email, password_hash, status, platform_role, email_verified_at, business_signup_at, must_change_password, updated_at)
VALUES (
  'b1111111-1111-4111-8111-111111111111',
  'Priya Verma',
  'unassigned-owner@portfolio.test',
  '$argon2id$v=19$m=19456,t=2,p=1$+eQ4lFfgkD1mwODO9kT6/g$VWuSoudu6TTr1AUxugtK5sej5DXJyrAH3owWBb7cpCA',
  'ACTIVE',
  NULL,
  NOW(),
  NOW(),
  false,
  NOW()
) ON CONFLICT (email) DO UPDATE SET
  password_hash = EXCLUDED.password_hash,
  email_verified_at = EXCLUDED.email_verified_at,
  business_signup_at = EXCLUDED.business_signup_at;

-- 2. Isolated business owner (Business 2: Zenith Consulting)
INSERT INTO users (id, name, email, password_hash, status, platform_role, email_verified_at, business_signup_at, must_change_password, updated_at)
VALUES (
  'b2222222-2222-4222-8222-222222222222',
  'Vikram Malhotra',
  'isolated-owner@portfolio.test',
  '$argon2id$v=19$m=19456,t=2,p=1$+eQ4lFfgkD1mwODO9kT6/g$VWuSoudu6TTr1AUxugtK5sej5DXJyrAH3owWBb7cpCA',
  'ACTIVE',
  NULL,
  NOW(),
  NOW(),
  false,
  NOW()
) ON CONFLICT (email) DO UPDATE SET
  password_hash = EXCLUDED.password_hash,
  email_verified_at = EXCLUDED.email_verified_at,
  business_signup_at = EXCLUDED.business_signup_at;

-- 3. Business 2: Zenith Consulting
INSERT INTO clinics (id, name, slug, timezone, currency, business_workspace, status, default_booking_horizon_days, default_lead_time_minutes, entitlement_mode, updated_at)
VALUES (
  'c2222222-2222-4222-8222-222222222222',
  'Zenith Consulting',
  'zenith-consulting-preview',
  'Asia/Kolkata',
  'INR',
  true,
  'ACTIVE',
  60,
  60,
  'RESTRICTED',
  NOW()
) ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  business_workspace = EXCLUDED.business_workspace,
  status = EXCLUDED.status;

-- 4. Membership for isolated owner
INSERT INTO clinic_users (id, clinic_id, user_id, role, status)
VALUES (
  'e2222222-2222-4222-8222-222222222222',
  'c2222222-2222-4222-8222-222222222222',
  'b2222222-2222-4222-8222-222222222222',
  'OWNER',
  'ACTIVE'
) ON CONFLICT DO NOTHING;

-- 5. Profile for Zenith Consulting
INSERT INTO portfolio_profiles (clinic_id, owner_name, category, description, website, timezone, updated_at)
VALUES (
  'c2222222-2222-4222-8222-222222222222',
  'Vikram Malhotra',
  'CONSULTANT',
  'Strategic growth and operations consulting for scaling companies.',
  'https://zenith.example',
  'Asia/Kolkata',
  NOW()
) ON CONFLICT (clinic_id) DO UPDATE SET
  owner_name = EXCLUDED.owner_name,
  description = EXCLUDED.description;

-- 6. Calendars
INSERT INTO portfolio_calendars (id, clinic_id, mode, timezone, policy_json, updated_at)
VALUES (
  'd1111111-1111-4111-8111-111111111111',
  'bedd924e-d715-42ab-b3d2-4e922e20bda2',
  'OWNER_APPROVAL',
  'Asia/Kolkata',
  '{"businessId":"bedd924e-d715-42ab-b3d2-4e922e20bda2","mode":"OWNER_APPROVAL","timezone":"Asia/Kolkata","bufferBeforeMinutes":10,"bufferAfterMinutes":10,"minimumNoticeMinutes":60,"maximumAdvanceDays":90,"meetingTypes":[{"id":"a66c1172-46d1-42ba-a173-10407f9c44e3","name":"Strategy Consultation","durationMinutes":45,"active":true}],"weeklyHours":[{"weekday":0,"windows":[],"breaks":[]},{"weekday":1,"windows":[{"startMinute":540,"endMinute":1020}],"breaks":[{"startMinute":780,"endMinute":840}]},{"weekday":2,"windows":[{"startMinute":540,"endMinute":1020}],"breaks":[{"startMinute":780,"endMinute":840}]},{"weekday":3,"windows":[{"startMinute":540,"endMinute":1020}],"breaks":[{"startMinute":780,"endMinute":840}]},{"weekday":4,"windows":[{"startMinute":540,"endMinute":1020}],"breaks":[{"startMinute":780,"endMinute":840}]},{"weekday":5,"windows":[{"startMinute":540,"endMinute":1020}],"breaks":[{"startMinute":780,"endMinute":840}]},{"weekday":6,"windows":[],"breaks":[]}],"closedDates":["2026-12-25"],"updatedAt":"2026-11-15T00:00:00.000Z"}'::jsonb,
  NOW()
) ON CONFLICT (clinic_id) DO UPDATE SET
  mode = EXCLUDED.mode,
  policy_json = EXCLUDED.policy_json;

INSERT INTO portfolio_calendars (id, clinic_id, mode, timezone, policy_json, updated_at)
VALUES (
  'd2222222-2222-4222-8222-222222222222',
  'c2222222-2222-4222-8222-222222222222',
  'INSTANT',
  'Asia/Kolkata',
  '{"businessId":"c2222222-2222-4222-8222-222222222222","mode":"INSTANT","timezone":"Asia/Kolkata","bufferBeforeMinutes":10,"bufferAfterMinutes":10,"minimumNoticeMinutes":30,"maximumAdvanceDays":60,"meetingTypes":[],"weeklyHours":[{"weekday":0,"windows":[],"breaks":[]},{"weekday":1,"windows":[{"startMinute":600,"endMinute":1080}],"breaks":[]},{"weekday":2,"windows":[{"startMinute":600,"endMinute":1080}],"breaks":[]},{"weekday":3,"windows":[{"startMinute":600,"endMinute":1080}],"breaks":[]},{"weekday":4,"windows":[{"startMinute":600,"endMinute":1080}],"breaks":[]},{"weekday":5,"windows":[{"startMinute":600,"endMinute":1080}],"breaks":[]},{"weekday":6,"windows":[],"breaks":[]}],"closedDates":[],"updatedAt":"2026-11-15T00:00:00.000Z"}'::jsonb,
  NOW()
) ON CONFLICT (clinic_id) DO UPDATE SET
  mode = EXCLUDED.mode,
  policy_json = EXCLUDED.policy_json;

-- 7. Assistants (FAQs and welcome copy)
INSERT INTO portfolio_assistants (clinic_id, welcome_text, fallback_text, items_json, updated_at)
VALUES (
  'bedd924e-d715-42ab-b3d2-4e922e20bda2',
  'Welcome to Studio North. How can we help you today?',
  'Thank you for reaching out to Studio North. Aarav will respond to your message shortly.',
  '[{"id":"b4673da9-a756-428d-b385-5bfa36b33a90","question":"What services do you provide?","answer":"We provide brand strategy, UI/UX design, and web architecture consulting.","keywords":["offerings","design","strategy"],"enabled":true,"showInMenu":true},{"id":"b4673da9-a756-428d-b385-5bfa36b33a91","question":"Where are you located?","answer":"We are based in Bangalore, India, and work with clients globally.","keywords":["location","office","bangalore"],"enabled":true,"showInMenu":true}]'::jsonb,
  NOW()
) ON CONFLICT (clinic_id) DO UPDATE SET
  welcome_text = EXCLUDED.welcome_text,
  fallback_text = EXCLUDED.fallback_text,
  items_json = EXCLUDED.items_json;

-- 8. Inquiries
INSERT INTO portfolio_inquiries (id, clinic_id, customer_phone, customer_name, subject, status, notes, updated_at)
VALUES
  (
    'f1111111-1111-4111-8111-111111111111',
    'bedd924e-d715-42ab-b3d2-4e922e20bda2',
    '+919876543210',
    'Rohan Gupta',
    'Brand identity consultation',
    'NEW',
    'Interested in full rebrand package for early 2027.',
    NOW()
  ),
  (
    'f2222222-2222-4222-8222-222222222222',
    'bedd924e-d715-42ab-b3d2-4e922e20bda2',
    '+919876543211',
    'Meera Kapoor',
    'Design sprint inquiry',
    'FOLLOW_UP',
    'Followed up on Monday regarding availability.',
    NOW()
  ),
  (
    'f3333333-3333-4333-8333-333333333333',
    'bedd924e-d715-42ab-b3d2-4e922e20bda2',
    '+919876543212',
    'Devendra Sharma',
    'Quarterly advisory retainer',
    'WON',
    'Contract signed.',
    NOW()
  ),
  (
    'f4444444-4444-4444-8444-444444444444',
    'c2222222-2222-4222-8222-222222222222',
    '+919999988888',
    'Isolated Lead',
    'Zenith private audit',
    'NEW',
    'Secret note belonging exclusively to Zenith Consulting.',
    NOW()
  )
ON CONFLICT (clinic_id, id) DO UPDATE SET
  customer_name = EXCLUDED.customer_name,
  subject = EXCLUDED.subject,
  status = EXCLUDED.status,
  notes = EXCLUDED.notes;

-- 9. Seed Portfolio Meetings (one confirmed, one pending) for testing calendar and dashboard
INSERT INTO portfolio_meetings (
  id, clinic_id, calendar_id, meeting_type_id, customer_name, customer_phone,
  starts_at, ends_at, reserved_starts_at, reserved_ends_at, status, idempotency_key, created_at, updated_at
)
VALUES
  (
    'a1111111-1111-4111-8111-111111111111',
    'bedd924e-d715-42ab-b3d2-4e922e20bda2',
    'd1111111-1111-4111-8111-111111111111',
    'a66c1172-46d1-42ba-a173-10407f9c44e3',
    'Karan Singhania',
    '+919876543299',
    NOW() + interval '2 days',
    NOW() + interval '2 days' + interval '45 minutes',
    NOW() + interval '2 days' - interval '10 minutes',
    NOW() + interval '2 days' + interval '55 minutes',
    'CONFIRMED',
    'seed-meeting-confirmed-1',
    NOW(),
    NOW()
  ),
  (
    'a2222222-2222-4222-8222-222222222222',
    'bedd924e-d715-42ab-b3d2-4e922e20bda2',
    'd1111111-1111-4111-8111-111111111111',
    'a66c1172-46d1-42ba-a173-10407f9c44e3',
    'Ananya Roy',
    '+919876543298',
    NOW() + interval '3 days',
    NOW() + interval '3 days' + interval '45 minutes',
    NOW() + interval '3 days' - interval '10 minutes',
    NOW() + interval '3 days' + interval '55 minutes',
    'PENDING',
    'seed-meeting-pending-1',
    NOW(),
    NOW()
  )
ON CONFLICT (clinic_id, idempotency_key) DO UPDATE SET
  customer_name = EXCLUDED.customer_name,
  status = EXCLUDED.status;

INSERT INTO portfolio_meeting_notices (
  id, clinic_id, meeting_id, kind, scheduled_for, next_attempt_at, status, attempts, created_at, updated_at
)
VALUES
  (
    'e1111111-1111-4111-8111-111111111111',
    'bedd924e-d715-42ab-b3d2-4e922e20bda2',
    'a1111111-1111-4111-8111-111111111111',
    'DAY_BEFORE',
    NOW() + interval '1 day',
    NOW() + interval '1 day',
    'PENDING',
    0,
    NOW(),
    NOW()
  )
ON CONFLICT (id) DO NOTHING;

COMMIT;
