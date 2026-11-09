# Clinic Platform End-to-End Audit Report

Audit completed: 2026-08-09

## Result

Code status: **PASS**  
Production Meta acceptance: **BLOCKED EXTERNALLY**

The modular NestJS/Next.js application remains a PostgreSQL-backed, Redis/BullMQ modular monolith. Clinic access is derived from authenticated membership. WhatsApp provider details remain behind the Meta adapter. Booking and appointment state are deterministic and do not depend on AI.

## Database and schema changes

- Added clinic currency as an ISO 4217 value.
- Added immutable appointment fee and currency snapshots so historical appointments do not change when catalog prices change.
- Added persistent conversation takeover actor and timestamp.
- Added `AUDIO` as a supported message type.
- Kept Doctor-to-Service as a real many-to-many relation through `DoctorService`.
- Added a safe migration with currency/fee backfills; no destructive schema reset is required.

Migration: `packages/database/prisma/migrations/20260808194500_clinic_currency_appointment_snapshot_takeover_media/migration.sql`.

## API changes

- Clinic profile and platform provisioning now read/write currency and timezone.
- Doctor and service currency is derived from the clinic, never trusted from a browser request.
- `PUT /api/v1/doctors/:id/services` atomically replaces validated clinic-scoped assignments.
- `GET /api/v1/availability/earliest` accepts an optional clinic-scoped doctor filter.
- New appointments require a service and revalidate the doctor/service/slot inside the transaction.
- `GET /api/v1/patients/:id` returns operational history, doctors seen, services used, and the Inbox conversation link.
- Patient summaries return last appointment, last doctor, next appointment, status, and contact data.
- Conversation responses include safe structured message metadata and delivery failure details.
- Takeover/resume persists mode, actor, time, and audit records.
- Inbox events use Redis pub/sub across API instances rather than process-local events.

## UI changes

- Clinic creation defaults to India (`Asia/Kolkata`, `INR`) and both values are proper dropdowns.
- Existing clinics remain editable; their saved values are not silently overwritten.
- Header shows the authenticated person's real name, clinic role, and clinic name.
- Shared timezone/currency formatters are used across Dashboard, Appointments, Patients, Inbox, Settings, and catalogs.
- Doctors can be created, edited, deactivated, assigned services, scheduled, given leave, and inspected for real next availability.
- Services can be created, edited, disabled, and assigned to doctors.
- Appointment creation loads real patients/services/doctors, filters doctors by service, fetches fresh availability, and displays API errors.
- Patient cards and details show last/next appointments, doctor, history, doctors seen, services used, and an Inbox shortcut.
- Inbox shows unread state, patient identity, human/bot state, takeover actor, message direction, delivery state, useful failure text, and clinic-local timestamps.
- Interactive replies display human text such as `Selected: General Consultation`; raw provider payloads are not shown.
- Image captions, document names, audio labels, shared locations, and unsupported message types render safely.
- Loading, empty, error, retry, and disabled states are present for operational screens.
- Development CSP permits the framework's development evaluator without weakening the production policy.

## Bugs fixed

- Generic clinic-reception identity instead of the signed-in person's name.
- India missing as the easy default during clinic creation.
- Browser/local timezone and hardcoded currency risks.
- Doctors appearing unavailable because service assignment or weekly hours were incomplete without a clear explanation.
- No direct doctor-service editor on the doctor workflow.
- No real doctor-specific next-availability display.
- Appointment creation UI missing from the operations workspace.
- Appointment requests able to omit the service contractually.
- Patient list/profile not making doctor history obvious.
- Process-local live events failing to update other API replicas.
- Takeover metadata not identifying who took control.
- Media and interactive messages lacking receptionist-friendly context.
- Empty WhatsApp service catalogs attempting an invalid empty interactive list.

## WhatsApp reliability and security

- GET verification and POST HMAC signature verification are separate and enforced.
- POST verification uses the preserved raw body and Meta app secret server-side.
- Receiving `phone_number_id` resolves the stored clinic connection; the client cannot select the webhook clinic.
- Provider event/message identifiers enforce idempotency and prevent duplicate bot actions.
- Valid webhooks are acknowledged quickly and durable BullMQ workers perform business processing.
- Outbound messages persist before send, store Meta message IDs, and progress through queued/sent/delivered/read/failed states.
- Human mode persists in PostgreSQL and automation exits before replying.
- Access tokens are encrypted at rest and never returned to the browser or written to logs.
- Interaction payloads are signed, expire, are clinic/conversation bound, and every entity is revalidated.
- Booking requires service → eligible doctor → fresh schedule/slot → confirmation and a transactional final overlap check.
- Twenty-five simultaneous patient webhook paths and double-booking races are covered by integration tests.

## Role and tenant controls

- Platform Owner can provision/select clinics through platform-guarded routes.
- Clinic Owner/Admin management permissions are enforced by backend permission guards.
- Receptionist can read patients/appointments and operate Inbox/takeover/manual replies, but cannot change clinic/WhatsApp/catalog administration.
- Tenant-owned queries scope clinic ID on the server; cross-clinic IDs return forbidden/not-found without exposing records.
- Tests cover clinic A/B doctors, services, patients, appointments, conversations, analytics, availability, webhooks, and outbound connections.

## Verification evidence

- Fresh disposable PostgreSQL database: all 11 migrations applied.
- API integration: 22 files, 92 tests passed.
- Database integration: 1 file, 2 tests passed.
- Unit/component: 116 tests passed.
- TypeScript strict typecheck: passed.
- Production builds: passed.
- API health/metrics E2E and admin utility/security tests: passed.
- Disposable database was dropped after verification.

## Files changed

Primary schema/contracts:

- `packages/database/prisma/schema.prisma`
- `packages/database/prisma/migrations/20260808194500_clinic_currency_appointment_snapshot_takeover_media/migration.sql`
- `packages/contracts/src/{clinic,platform,tenancy,catalog,appointment,availability,patient,conversation,index}.ts`

Primary backend:

- `apps/api/src/{clinic,platform,doctors,services,availability,appointments,patients,conversations,live-events}/**`
- `apps/api/src/automation/booking-flow.service.ts`
- `apps/api/src/whatsapp/meta/meta-webhook-parser.ts`
- `apps/api/src/whatsapp/processing/webhook-event-processor.service.ts`
- Related unit/integration specs under `apps/api/src/**/*.spec.ts` and `apps/api/test/**/*.integration-spec.ts`

Primary admin:

- `apps/admin/components/{appointments,catalog,patients,inbox,platform,settings,dashboard}-workspace.tsx`
- `apps/admin/components/timezone-select.tsx`
- `apps/admin/lib/{clinic-format,clinic-form-options,security-headers}.ts`
- `apps/admin/app/globals.css`
- `apps/admin/next.config.ts`

Documentation:

- `docs/IMPLEMENTATION_STATUS.md`
- `docs/WHATSAPP_INTEGRATION_AUDIT_REPORT.md`
- `docs/decisions/011-live-event-transport-boundary.md`

## Still blocked by Meta

The repository cannot grant Meta approval or prove a production phone that is not yet owned/configured in the clinic's Meta account. Before launch, the account owner must complete business verification if required, add/verify the real clinic phone, add billing, approve templates, subscribe the WABA, publish the app with required permissions, and perform the live checks below. Do not paste tokens into chat or commit them.

## Exact manual end-to-end verification

1. Sign in as Platform Owner and create **Demo Clinic** with timezone **Asia/Kolkata** and currency **INR**.
2. Create **General Consultation**, duration **30 minutes**, fee **₹500**, active.
3. Create **Dr Test**, fee **₹500**, default slot **30 minutes**, active.
4. On Doctors, assign **General Consultation** to **Dr Test**.
5. Save Monday-Saturday working hours as **09:00-17:00**. Confirm the doctor card shows a real next availability.
6. Create receptionist **Rahul Sharma**, sign out, and sign in as that receptionist.
7. Confirm the header shows **Rahul Sharma**, **Receptionist**, and **Demo Clinic**. Confirm Settings/WhatsApp credential controls are not available to this role.
8. In Clinic Owner Settings → WhatsApp, save the real/test WABA, phone-number ID, number, access token, and verify token. Validate credentials, verify the callback, subscribe the WABA, and confirm the readiness card is ready.
9. Keep API, worker, Redis, PostgreSQL, admin, and the HTTPS tunnel/deployment running. Send **Hi** from an allowed patient WhatsApp number.
10. Confirm one patient, one conversation, one inbound message, and one bot menu appear; refresh the Inbox and confirm they remain.
11. Select Book Appointment → General Consultation → Dr Test → date → time → Confirm. Confirm WhatsApp displays service, doctor, clinic-local date/time, and ₹500 without database IDs.
12. Open Appointments and verify clinic, patient, service, doctor, Asia/Kolkata time, INR, ₹500 snapshot, and confirmed status.
13. Open Patients and verify last/next appointment, Dr Test, General Consultation, history, and Open WhatsApp conversation.
14. As Rahul, click **Take over**. Refresh and confirm **Human handling · Rahul Sharma** remains.
15. Send **Hello receptionist** from the patient. Confirm it appears live and the bot sends no response.
16. Send **Hello, how can I help you?** from Inbox. Confirm queued/sent/delivered/read progression and receipt on the real WhatsApp phone.
17. Click **Resume bot**, refresh, send **menu**, and confirm automation responds again.
18. Repeat with a second clinic/phone connection and verify each inbound message and outbound reply stays in its own clinic.
