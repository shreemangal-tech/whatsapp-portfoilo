# Clinic WhatsApp Receptionist — Codex Handoff Bundle

> This file combines the master plan and Codex execution instructions. Prefer keeping the separate files in the repository so Codex can use `AGENTS.md` as persistent repository guidance.

---

# Clinic WhatsApp Receptionist — Master Development Plan

## 1. Product Goal

Build a production-ready, multi-tenant SaaS for clinics that turns WhatsApp into a receptionist and appointment operations channel.

The product is **not** a generic FAQ chatbot. Its core value is:

- Real doctor availability
- Appointment booking
- Appointment rescheduling and cancellation
- Doctor timings, fees, services, and clinic location
- Appointment confirmations and reminders
- Reception/staff handoff
- Shared WhatsApp inbox
- Clinic operations dashboard
- Reliable message status tracking
- Multi-clinic isolation and administration

V1 deliberately excludes diagnosis, prescriptions, medical records, insurance, lab management, pharmacy inventory, video consultation, marketing broadcasts, and AI-generated clinical advice.

---

# 2. Product Principles

1. **Deterministic first**
   - Booking and clinic operations must use explicit state machines and database data.
   - Do not use an LLM to decide appointment state, availability, money, or cancellations.

2. **Multi-tenant from day one**
   - Every clinic-owned record is scoped to a clinic.
   - Tenant isolation is mandatory in services, queries, tests, and logs.

3. **One modular monolith**
   - Do not start with microservices.
   - Keep clear module boundaries so services can be separated later if scale requires it.

4. **WhatsApp is a channel, not the source of truth**
   - PostgreSQL is the operational source of truth.
   - WhatsApp sends/receives messages; appointment state lives in our backend.

5. **No hardcoded business data**
   - Clinic name, doctors, schedules, fees, services, address, templates, slot rules, and WhatsApp identifiers come from configuration/database/environment.
   - Production flows must not depend on seed/demo data.

6. **Reliability before cleverness**
   - Idempotent webhooks.
   - Durable asynchronous jobs.
   - Delivery-state tracking.
   - Concurrency-safe appointment creation.
   - Retries with limits and dead-letter handling.

7. **Privacy by minimization**
   - V1 stores only the patient/contact information needed for communication and appointment operations.
   - Do not store diagnoses, prescriptions, symptoms, reports, or clinical notes in V1.

---

# 3. V1 Scope

## 3.1 Patient WhatsApp capabilities

### Root menu
- Book Appointment
- My Appointment
- Doctor Timings
- Consultation Fee
- Clinic Services
- Clinic Address
- Talk to Reception

### Appointment booking
1. Choose service, when applicable.
2. Choose doctor or "Any available doctor".
3. Choose date.
4. Choose an available slot.
5. Confirm summary.
6. Create appointment.
7. Send booking confirmation and booking reference.

### My Appointment
- Show the next upcoming appointment matched to the WhatsApp phone number.
- If multiple upcoming appointments exist, show a selectable list.
- Actions:
  - Reschedule
  - Cancel
  - Talk to Reception

### Reschedule
- Select appointment.
- Select new date.
- Select new available slot.
- Confirm.
- Update appointment atomically.
- Add appointment-event history.
- Send confirmation.

### Cancel
- Select appointment.
- Ask for explicit confirmation.
- Cancel.
- Free the slot.
- Record cancellation source and timestamp.
- Send confirmation.

### Informational flows
- Doctor timings
- Consultation fees
- Services
- Address/location
- Opening hours

### Human handoff
- Patient can request receptionist.
- Conversation switches from BOT to HUMAN.
- Bot does not keep interrupting the receptionist.
- Staff can manually resume automation.

---

## 3.2 Clinic staff/admin capabilities

### Dashboard
- Today's appointments
- Confirmed
- Pending
- Cancelled
- Completed
- No-show
- Upcoming appointments
- Recent conversations
- Reception handoff queue

### Appointments
- Day/week/list view
- Filter by doctor, status, date
- Create manually
- Reschedule
- Cancel
- Confirm
- Complete
- Mark no-show
- Search patient
- View appointment history

### Doctors
- Create/edit/deactivate
- Name
- Specialization
- Consultation fee
- Default slot duration
- Booking lead time
- Booking horizon
- Working schedule
- Breaks
- Date exceptions/leave
- Assigned services

### Services
- Create/edit/deactivate
- Name
- Description
- Duration
- Fee, when service-specific
- Doctors who provide the service

### Patients
- Name
- WhatsApp phone number
- Last appointment
- Upcoming appointment
- Appointment history
- Conversation history
- No clinical notes in V1

### Inbox
- Conversation list
- Unread count
- Search
- Filter BOT/HUMAN
- Assign conversation to team member
- Receive messages live
- Send manual text
- See sent/delivered/read/failed states
- Switch BOT/HUMAN mode
- Resume automation
- Show patient and upcoming appointment context

### Settings
- Clinic name
- Clinic logo
- Timezone
- Address
- Map/location information
- Opening hours
- Contact details
- Default booking settings
- WhatsApp connection
- Reminder settings
- Team members and roles

---

# 4. Recommended Technology Stack

Use current stable releases at bootstrap time and pin exact versions in the lockfile. Do not use beta/canary packages without a documented reason.

## Monorepo
- pnpm workspace
- Turborepo

## Admin web application
- Next.js
- TypeScript
- Tailwind CSS
- shadcn/ui
- TanStack Query
- React Hook Form
- Zod
- date-fns or Luxon for presentation/date helpers

## Backend
- NestJS
- TypeScript
- REST API
- OpenAPI/Swagger
- PostgreSQL
- Prisma ORM
- Redis
- BullMQ

## Live inbox
- WebSocket gateway or Server-Sent Events
- Prefer SSE if only server-to-browser updates are required.
- Use WebSockets if later typing/presence/two-way real-time features justify it.

## WhatsApp
- Official Meta WhatsApp Cloud API
- Provider adapter interface so a BSP can be added later without changing business logic.

## Testing
- Vitest/Jest as appropriate to chosen frameworks
- Supertest for API integration
- Testcontainers for PostgreSQL/Redis integration tests where practical
- Playwright for browser E2E
- k6 or Artillery for webhook/load smoke tests

## Dev environment
- Docker Compose for PostgreSQL + Redis
- `.env.example`
- local webhook tunnel documented for Meta callback testing

---

# 5. High-Level Architecture

```text
                         ┌───────────────────────────────┐
                         │        Meta WhatsApp          │
                         │          Cloud API            │
                         └──────────────┬────────────────┘
                                        │
                                HTTPS Webhooks
                                        │
                                        ▼
┌─────────────────────────────────────────────────────────────────────┐
│                       NestJS Application                            │
│                                                                     │
│  Webhook Controller                                                 │
│       │                                                             │
│       ├── signature verification                                    │
│       ├── raw event persistence / dedupe                            │
│       └── enqueue processing                                        │
│                     │                                               │
│                     ▼                                               │
│                Redis / BullMQ                                       │
│                     │                                               │
│                     ▼                                               │
│  Conversation/Automation Engine                                     │
│        │            │              │                                │
│        ▼            ▼              ▼                                │
│   Scheduling    Appointments     WhatsApp Sender                    │
│        │            │              │                                │
│        └────────────┴──────────────┘                                │
│                     │                                               │
│                     ▼                                               │
│                 PostgreSQL                                          │
│                                                                     │
│  Auth | Tenancy | Clinic | Doctors | Services | Patients | Inbox    │
│  Reminders | Audit | Analytics | WhatsApp Connection                │
└─────────────────────────┬───────────────────────────────────────────┘
                          │ REST + live updates
                          ▼
                ┌─────────────────────┐
                │   Clinic Admin UI   │
                └─────────────────────┘
```

---

# 6. Monorepo Structure

```text
/
├── AGENTS.md
├── README.md
├── MASTER_DEVELOPMENT_PLAN.md
├── CODEX_START_HERE.md
├── pnpm-workspace.yaml
├── turbo.json
├── package.json
├── .env.example
├── .editorconfig
├── .gitignore
│
├── apps/
│   ├── api/
│   │   └── src/
│   │       ├── main.ts
│   │       ├── app.module.ts
│   │       ├── common/
│   │       ├── auth/
│   │       ├── tenancy/
│   │       ├── clinics/
│   │       ├── users/
│   │       ├── doctors/
│   │       ├── services/
│   │       ├── schedules/
│   │       ├── appointments/
│   │       ├── patients/
│   │       ├── whatsapp/
│   │       ├── conversations/
│   │       ├── automation/
│   │       ├── reminders/
│   │       ├── inbox/
│   │       ├── audit/
│   │       └── analytics/
│   │
│   └── admin/
│       ├── app/
│       ├── components/
│       ├── features/
│       ├── hooks/
│       ├── lib/
│       └── types/
│
├── packages/
│   ├── database/
│   │   ├── prisma/
│   │   └── src/
│   ├── contracts/
│   ├── ui/
│   ├── config/
│   └── test-fixtures/
│
├── infra/
│   ├── docker/
│   └── deployment/
│
└── docs/
    ├── architecture/
    ├── api/
    ├── whatsapp/
    ├── runbooks/
    └── decisions/
```

---

# 7. Backend Modules

## AuthModule
Responsibilities:
- Login/logout
- Password hashing with Argon2
- Access + refresh session handling
- Password reset foundation
- Session revocation
- Current user

## TenancyModule
Responsibilities:
- Resolve active clinic
- Enforce clinic scope
- Tenant-aware helpers/repositories
- Tenant boundary guards
- Tenant isolation tests

## ClinicModule
Responsibilities:
- Clinic profile
- Timezone
- location/address
- opening hours
- default booking policy

## UsersModule
Roles:
- OWNER
- ADMIN
- RECEPTIONIST

Permissions should be explicit and centralized.

## DoctorsModule
Responsibilities:
- Doctor CRUD
- active/inactive
- specialization
- consultation fee
- slot duration
- booking lead time
- booking horizon
- service assignments

## SchedulesModule
Responsibilities:
- Weekly schedules
- breaks
- leave/closed dates
- custom date availability
- timezone-safe slot generation

## ServicesModule
Responsibilities:
- Clinic services
- durations
- pricing
- doctor/service mapping

## PatientsModule
Responsibilities:
- Normalize WhatsApp phone numbers
- Upsert patient/contact by clinic + E.164 number
- Appointment summary
- Conversation linkage

## AppointmentsModule
Responsibilities:
- Create
- Confirm
- Reschedule
- Cancel
- Complete
- No-show
- history/events
- concurrency protection

## WhatsAppModule
Responsibilities:
- Meta webhook verification
- POST webhook authenticity verification
- inbound parser
- outbound sender
- templates
- status callbacks
- retry policy
- provider adapter

## ConversationsModule
Responsibilities:
- Conversation creation
- message storage
- unread state
- BOT/HUMAN mode
- assignment
- customer-service-window timestamps

## AutomationModule
Responsibilities:
- Deterministic conversation state machine
- command/menu routing
- booking draft
- validation
- response composition
- stop processing in HUMAN mode

## ReminderModule
Responsibilities:
- Schedule reminders
- approved-template sending where required
- cancel obsolete reminders after cancel/reschedule
- retry and failure tracking

## InboxModule
Responsibilities:
- Staff conversation queries
- manual send
- assignment
- handoff
- live update events

## AuditModule
Responsibilities:
- Security-sensitive and operational audit events
- actor
- entity
- old/new values where appropriate
- timestamp
- request/correlation id

## AnalyticsModule
V1 metrics:
- bookings
- cancellations
- no-shows
- bot bookings
- receptionist handoffs
- reminder status
- message delivery failures

---

# 8. Database Model

All IDs should be UUIDs or UUID-compatible generated IDs. All timestamps are stored in UTC. Convert to clinic timezone at the application boundary/UI.

## clinics
- id
- name
- slug
- timezone
- status
- phone
- email
- address_line_1
- address_line_2
- city
- state
- postal_code
- country
- latitude nullable
- longitude nullable
- default_booking_horizon_days
- default_lead_time_minutes
- created_at
- updated_at

## clinic_users
- id
- clinic_id
- user_id
- role
- status
- created_at

Unique:
- clinic_id + user_id

## users
- id
- name
- email
- password_hash
- status
- last_login_at
- created_at
- updated_at

## whatsapp_connections
- id
- clinic_id
- provider
- waba_id
- phone_number_id
- display_phone_number
- business_account_name nullable
- access_token_ciphertext
- token_key_version
- verify_token_ciphertext
- connection_status
- last_webhook_at
- created_at
- updated_at

Do not return token fields through normal API serializers.

## doctors
- id
- clinic_id
- name
- specialization
- consultation_fee_minor
- currency
- default_slot_duration_minutes
- booking_horizon_days nullable
- lead_time_minutes nullable
- is_active
- created_at
- updated_at

## services
- id
- clinic_id
- name
- description nullable
- duration_minutes
- fee_minor nullable
- currency
- is_active
- created_at
- updated_at

## doctor_services
- doctor_id
- service_id
- fee_override_minor nullable
- duration_override_minutes nullable

Unique:
- doctor_id + service_id

## doctor_weekly_schedules
- id
- clinic_id
- doctor_id
- weekday
- start_local_time
- end_local_time
- is_active

Allow multiple ranges per day.

## doctor_schedule_breaks
- id
- clinic_id
- doctor_id
- weekday
- start_local_time
- end_local_time

## doctor_schedule_exceptions
- id
- clinic_id
- doctor_id
- local_date
- type: CLOSED | CUSTOM_HOURS
- custom_start_local_time nullable
- custom_end_local_time nullable
- reason nullable

## patients
- id
- clinic_id
- whatsapp_e164
- name nullable
- email nullable
- status
- first_seen_at
- last_seen_at
- created_at
- updated_at

Unique:
- clinic_id + whatsapp_e164

## appointments
- id
- clinic_id
- patient_id
- doctor_id
- service_id nullable
- start_at
- end_at
- timezone
- status: HELD | CONFIRMED | CANCELLED | COMPLETED | NO_SHOW
- source: WHATSAPP_BOT | WHATSAPP_HUMAN | ADMIN
- booking_reference
- cancellation_reason nullable
- cancelled_at nullable
- created_by_user_id nullable
- created_at
- updated_at

Indexes:
- clinic_id + start_at
- doctor_id + start_at
- patient_id + start_at
- status

### Concurrency requirement
Appointment creation/reschedule must be concurrency safe.

Recommended approach:
- Open a PostgreSQL transaction.
- Acquire a transaction-scoped advisory lock derived from doctor ID + local date.
- Re-check overlapping HELD/CONFIRMED appointments inside the transaction.
- Create/update only if no overlap exists.
- Commit.
- Never rely only on "slot was available when shown to the user."

Optional stronger database constraint can be added later using PostgreSQL range/exclusion constraints.

## appointment_events
- id
- clinic_id
- appointment_id
- event_type
- actor_type: PATIENT | USER | SYSTEM
- actor_user_id nullable
- metadata_json
- created_at

Events:
- CREATED
- CONFIRMED
- RESCHEDULED
- CANCELLED
- COMPLETED
- NO_SHOW
- REMINDER_SENT
- REMINDER_FAILED

## conversations
- id
- clinic_id
- patient_id
- whatsapp_phone_number_id
- mode: BOT | HUMAN
- status: OPEN | CLOSED
- assigned_user_id nullable
- bot_state
- bot_context_json
- last_inbound_at
- last_outbound_at
- last_message_at
- unread_count
- handoff_requested_at nullable
- created_at
- updated_at

## messages
- id
- clinic_id
- conversation_id
- provider_message_id nullable
- direction: INBOUND | OUTBOUND
- sender_type: PATIENT | BOT | USER | SYSTEM
- message_type: TEXT | INTERACTIVE | TEMPLATE | IMAGE | DOCUMENT | LOCATION | UNSUPPORTED
- text_body nullable
- structured_payload_json nullable
- provider_payload_json nullable
- status: RECEIVED | QUEUED | SENT | DELIVERED | READ | FAILED
- failure_code nullable
- failure_message nullable
- sent_by_user_id nullable
- created_at
- updated_at

Unique when non-null:
- clinic_id + provider_message_id

## webhook_events
- id
- provider
- event_key
- payload_hash
- payload_json
- received_at
- processed_at nullable
- processing_status: RECEIVED | PROCESSED | FAILED | IGNORED
- retry_count
- error nullable

Unique:
- provider + event_key, when a stable event key exists

## reminder_records
- id
- clinic_id
- appointment_id
- reminder_type
- scheduled_for
- status: SCHEDULED | SENT | CANCELLED | FAILED
- provider_message_id nullable
- attempts
- last_error nullable
- created_at
- updated_at

## message_templates
- id
- clinic_id
- provider
- provider_template_name
- language_code
- purpose
- category nullable
- approval_status
- components_json
- is_active
- created_at
- updated_at

## audit_logs
- id
- clinic_id
- actor_user_id nullable
- actor_type
- action
- entity_type
- entity_id nullable
- before_json nullable
- after_json nullable
- request_id
- ip_address nullable
- created_at

---

# 9. Scheduling Engine

The scheduling engine is a core domain component and must have extensive unit tests.

## Inputs
- clinic
- doctor
- optional service
- local date
- weekly schedule
- breaks
- exceptions
- appointment duration
- lead time
- booking horizon
- current time
- existing appointments

## Algorithm
1. Validate requested local date is within booking horizon.
2. Load weekly availability for the local weekday.
3. Apply schedule exception.
4. Remove breaks.
5. Determine duration:
   - doctor-service override
   - service duration
   - doctor default duration
6. Generate candidate intervals.
7. Remove intervals that begin before required lead time.
8. Remove overlapping HELD/CONFIRMED appointments.
9. Return sorted slots in clinic timezone.
10. On final booking, perform a fresh transactional overlap check.

## Required edge cases
- timezone offsets
- daylight saving regions even if first target is India
- midnight boundaries
- breaks
- doctor leave
- custom schedule day
- simultaneous bookings
- cancelled appointment becomes available
- rescheduled appointment releases old time only after new slot is safely acquired
- service-specific duration
- inactive doctor
- inactive service
- lead time
- booking horizon

---

# 10. WhatsApp Cloud API Integration

## Provider abstraction

```ts
interface MessagingProvider {
  sendText(input: SendTextInput): Promise<SendResult>;
  sendInteractive(input: SendInteractiveInput): Promise<SendResult>;
  sendTemplate(input: SendTemplateInput): Promise<SendResult>;
  markRead(input: MarkReadInput): Promise<void>;
  parseWebhook(payload: unknown): ProviderEvent[];
  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean;
}
```

Implement:
- `MetaWhatsAppProvider`

Business modules must not call raw Graph endpoints directly.

## Webhook routes

### GET /webhooks/whatsapp
Purpose:
- Meta webhook subscription verification.
- Validate verify token.
- Return challenge only when valid.

### POST /webhooks/whatsapp
Required sequence:
1. Preserve raw request body.
2. Validate authenticity/signature.
3. Parse basic envelope.
4. Persist/dedupe webhook event.
5. Queue processing.
6. Return 200 quickly.
7. Process business logic asynchronously.

Never perform a long booking workflow synchronously before acknowledging Meta.

## Inbound types V1
Support:
- text
- interactive button reply
- interactive list reply
- location where useful
- unsupported fallback

## Outbound types V1
Support:
- text
- interactive buttons
- interactive lists
- template messages
- location/contact information if needed

## Message state
Use webhook status events to update:
- SENT
- DELIVERED
- READ
- FAILED

## Customer-service window
Track the last inbound patient message. Free-form/interactive messaging rules depend on the current WhatsApp customer-service window. Appointment reminders or other business-initiated messages outside the allowed window must use approved message templates.

Do not encode timing/compliance assumptions in UI components. Centralize them in the WhatsApp messaging policy service.

## Graph API version
- Read from environment/config.
- Pin a tested supported version for each release.
- Never scatter version literals across the codebase.

## Secrets
- Access tokens and verify tokens are secrets.
- Encrypt at rest.
- Redact from logs.
- Never expose to frontend.
- Never commit to repository.

---

# 11. Conversation State Machine

Keep bot state deterministic.

## Root states

```text
IDLE
ROOT_MENU
BOOK_SERVICE
BOOK_DOCTOR
BOOK_DATE
BOOK_SLOT
BOOK_CONFIRM
MY_APPOINTMENTS
APPOINTMENT_ACTION
RESCHEDULE_DATE
RESCHEDULE_SLOT
RESCHEDULE_CONFIRM
CANCEL_CONFIRM
SHOW_TIMINGS
SHOW_FEES
SHOW_SERVICES
SHOW_ADDRESS
HANDOFF
```

Use a versioned state context:

```json
{
  "version": 1,
  "bookingDraft": {
    "serviceId": null,
    "doctorId": null,
    "date": null,
    "slotStart": null
  },
  "selectedAppointmentId": null,
  "lastMenuAt": null
}
```

## Rules
- Every user message is processed against current state.
- Validate every selected ID against the active clinic.
- Never trust button payloads without server-side validation.
- If a state becomes invalid due to changed availability, explain and return to slot selection.
- Support `menu`, `hi`, `hello`, `start` as safe reset intents.
- Support `reception`, `human`, `agent` as handoff intents.
- Human mode bypasses bot state processing.
- Add inactivity expiry so an old half-completed booking does not resume days later.
- State reset must not delete conversation/message history.

---

# 12. Patient WhatsApp Flow Specifications

## 12.1 Greeting / root menu

If a new/open BOT conversation receives a greeting:

```text
Hello 👋 Welcome to {Clinic Name}.

How can we help you?

• Book Appointment
• My Appointment
• Doctor Timings
• Consultation Fee
• Services
• Clinic Address
• Talk to Reception
```

Prefer WhatsApp interactive list/button UI where allowed; fall back to numbered text only when needed.

## 12.2 Book appointment

```text
Book Appointment
→ choose service (optional)
→ choose doctor / any doctor
→ choose date
→ query real slots
→ choose slot
→ show confirmation summary
→ transactional create
→ send booking reference
→ schedule reminders
→ state = ROOT_MENU/IDLE
```

If slot is taken between display and confirmation:

```text
That slot was just booked by another patient.
Here are the next available times:
...
```

Never double-book.

## 12.3 Any available doctor
- Query doctors that provide selected service.
- Calculate availability.
- Show earliest options with doctor names.
- On selection, bind doctor + slot.

## 12.4 My appointment
Lookup by:
- clinic ID
- patient derived from WhatsApp E.164 number
- upcoming appointment status

Never let a provided external ID bypass clinic/patient ownership checks.

## 12.5 Human handoff
On selection:
- set conversation.mode = HUMAN
- set handoff_requested_at
- notify admin live inbox
- send one acknowledgement
- do not continue bot automation

---

# 13. Reminder System

## V1 reminder policy
Configurable by clinic, with sane defaults:
- 24 hours before appointment
- optional 2 hours before appointment

## Rules
- Use durable jobs.
- Persist reminder record before/when scheduling.
- Jobs are idempotent.
- On appointment cancellation, cancel future reminder jobs.
- On reschedule, invalidate old reminder jobs and create new ones.
- Check appointment state again immediately before sending.
- Outside WhatsApp's allowed free-form window, use an approved template.
- Store send result and provider message ID.
- Retry transient failures with exponential backoff and max attempts.
- Permanent template/configuration failures go to failed state and admin visibility.

## Template examples to prepare
- appointment_confirmation
- appointment_reminder
- appointment_rescheduled
- appointment_cancelled

Actual templates must match provider approval and clinic configuration.

---

# 14. Human Inbox

## Conversation list
Each row:
- patient name/phone
- last message preview
- last message time
- unread count
- BOT/HUMAN badge
- assigned staff
- appointment badge when upcoming

## Conversation panel
- chronological messages
- delivery/read status
- manual reply composer
- patient context
- upcoming appointment context
- takeover/resume toggle
- assign staff

## Real-time behavior
When webhook processor saves an inbound message:
1. update conversation
2. increment unread count
3. publish app event
4. push update to subscribed clinic clients

Tenant-scoped subscriptions are mandatory.

---

# 15. Admin UI Information Architecture

## Main navigation
- Dashboard
- Appointments
- Inbox
- Doctors
- Services
- Patients
- Settings

## Dashboard
Cards:
- Today's total
- Confirmed
- Cancelled
- Completed
- No-show
- Handoff waiting

Sections:
- next appointments
- recent conversations
- message failures requiring attention

## Appointments
Desktop:
- date filter
- doctor filter
- status filter
- list/calendar
- quick actions

Mobile/tablet:
- card/list first
- avoid wide tables requiring horizontal scrolling for core actions

## Inbox
Three-pane desktop where space permits:
- conversations
- message thread
- patient/appointment context

Responsive fallback:
- conversation list → detail screen

## Settings sections
- Clinic profile
- Business hours
- Booking policy
- WhatsApp connection
- Reminders
- Team & roles

---

# 16. REST API Plan

Prefix:
`/api/v1`

## Auth
- POST /auth/login
- POST /auth/refresh
- POST /auth/logout
- GET /auth/me

## Clinics
- GET /clinics/current
- PATCH /clinics/current

## Team
- GET /team
- POST /team
- PATCH /team/:id
- DELETE /team/:id or deactivate

## Doctors
- GET /doctors
- POST /doctors
- GET /doctors/:id
- PATCH /doctors/:id
- DELETE /doctors/:id (prefer deactivate)
- PUT /doctors/:id/schedule
- GET /doctors/:id/schedule
- POST /doctors/:id/exceptions
- DELETE /doctors/:id/exceptions/:exceptionId

## Services
- GET /services
- POST /services
- PATCH /services/:id
- DELETE /services/:id
- PUT /services/:id/doctors

## Availability
- GET /availability?doctorId=&serviceId=&date=
- GET /availability/earliest?serviceId=&dateFrom=

## Patients
- GET /patients
- GET /patients/:id
- GET /patients/:id/appointments
- GET /patients/:id/conversations

## Appointments
- GET /appointments
- POST /appointments
- GET /appointments/:id
- POST /appointments/:id/reschedule
- POST /appointments/:id/cancel
- POST /appointments/:id/confirm
- POST /appointments/:id/complete
- POST /appointments/:id/no-show

## Conversations
- GET /conversations
- GET /conversations/:id
- GET /conversations/:id/messages
- POST /conversations/:id/messages
- POST /conversations/:id/handoff
- POST /conversations/:id/resume-bot
- POST /conversations/:id/assign
- POST /conversations/:id/read

## WhatsApp
- GET /whatsapp/connection
- POST /whatsapp/connection
- POST /whatsapp/connection/test
- DELETE /whatsapp/connection
- GET /whatsapp/templates
- POST /whatsapp/templates/sync

## Webhooks
- GET /webhooks/whatsapp
- POST /webhooks/whatsapp

## Analytics
- GET /analytics/dashboard?date=
- GET /analytics/appointments?from=&to=

All list APIs:
- pagination
- sort
- filtering
- tenant scoping

All mutations:
- validation
- authorization
- audit where appropriate

---

# 17. API Response/Error Standard

Use a consistent envelope only if it genuinely improves frontend handling. Do not double-wrap framework objects unnecessarily.

Recommended error shape:

```json
{
  "statusCode": 409,
  "code": "SLOT_NO_LONGER_AVAILABLE",
  "message": "The selected appointment slot is no longer available.",
  "requestId": "..."
}
```

Domain error codes:
- SLOT_NO_LONGER_AVAILABLE
- DOCTOR_INACTIVE
- SERVICE_INACTIVE
- OUTSIDE_BOOKING_HORIZON
- APPOINTMENT_NOT_FOUND
- APPOINTMENT_ALREADY_CANCELLED
- INVALID_CONVERSATION_STATE
- WHATSAPP_NOT_CONNECTED
- WHATSAPP_TEMPLATE_REQUIRED
- WHATSAPP_SEND_FAILED
- FORBIDDEN
- TENANT_MISMATCH

Frontend logic should key off stable `code`, not brittle message text.

---

# 18. Authentication and Authorization

## Session approach
Recommended:
- short-lived access token
- rotating refresh token in secure HttpOnly cookie, or secure server-side sessions
- CSRF protection appropriate to chosen pattern

## Passwords
- Argon2id
- rate-limit login
- generic login failure response

## RBAC
OWNER:
- full clinic access
- team
- WhatsApp connection
- settings

ADMIN:
- operational settings
- doctors/services
- appointments
- inbox

RECEPTIONIST:
- appointments
- patients
- inbox
- limited read-only clinic information

Enforce permissions in backend, not only by hiding UI.

---

# 19. Tenant Isolation

This is a release blocker.

Rules:
- Never accept clinic ID from normal client payload to decide access.
- Resolve clinic membership from authenticated session.
- Every tenant-owned query contains clinic scope.
- Relations must be validated within same clinic.
- Background jobs carry clinic ID and revalidate entities.
- Webhook clinic is resolved from WhatsApp phone-number ID / connection.
- WebSocket/SSE subscriptions are clinic-scoped.
- Logs include clinic ID but never secrets.

Required security tests:
- User from Clinic A cannot read Clinic B patient.
- User from Clinic A cannot mutate Clinic B appointment.
- Cross-tenant doctor/service IDs are rejected.
- Conversation message send cannot cross clinic.
- Webhook maps only to owning clinic.

---

# 20. Webhook Reliability

## Idempotency
WhatsApp can retry webhooks. Processing must tolerate duplicates.

For each provider event:
- compute/use stable event key
- persist before processing
- if processed, no-op
- message provider ID has uniqueness protection
- appointment command handlers must be idempotent where applicable

## Queue
Queues:
- whatsapp-inbound
- whatsapp-outbound
- reminder
- webhook-retry

## Retry policy
Classify errors:
- transient: timeout, 429, provider 5xx
- permanent: invalid recipient, rejected template, auth/config invalid

Transient:
- exponential backoff
- jitter
- max attempts

Permanent:
- mark failed
- admin visibility
- no infinite retry loop

## Dead letter
Failed jobs after max attempts should be inspectable/replayable by an operator.

---

# 21. Observability

## Structured logs
Fields:
- timestamp
- level
- service/module
- request_id
- clinic_id
- user_id when applicable
- conversation_id
- appointment_id
- provider_message_id
- event

Never log:
- access tokens
- refresh tokens
- passwords
- complete raw sensitive payloads by default

## Metrics
- webhook events/minute
- webhook processing failures
- outbound send failures
- queue depth
- job age
- booking success/failure
- slot conflict rate
- handoff count
- reminder sent/failed
- API p95 latency

## Error tracking
Use Sentry or equivalent.

## Health
- GET /health/live
- GET /health/ready

Readiness verifies required dependencies.

---

# 22. Security Requirements

- HTTPS only in deployed environments
- raw webhook signature verification
- secrets in secret manager/environment, never repository
- encrypt WhatsApp access tokens at rest
- strict input validation
- API rate limiting
- authorization guards
- tenant isolation
- secure cookies
- controlled CORS
- CSP for admin app
- dependency vulnerability scanning
- audit log
- database backups
- restore procedure
- least-privilege database role
- no PHI/clinical data in V1
- avoid displaying full patient data in logs
- configurable retention strategy for provider raw payloads

---

# 23. Privacy / Product Boundaries

V1 is an appointment and communication product, not an electronic medical record.

Store:
- patient name
- WhatsApp number
- appointment details
- operational conversation messages

Do not intentionally collect/store:
- diagnosis
- prescription
- symptoms
- medical reports
- detailed health history

If a patient voluntarily sends health information:
- treat message data as sensitive
- do not use it for automated medical conclusions
- minimize retention when product policy allows
- route to human reception when appropriate

Before expanding into medical records or clinical decision support, conduct a separate legal/privacy/security review for target jurisdictions.

---

# 24. Appointment Lifecycle

```text
HELD (optional short-lived reservation)
   │
   ├── expires → removed/expired
   │
   ▼
CONFIRMED
   │
   ├── CANCELLED
   ├── COMPLETED
   └── NO_SHOW
```

For V1, HELD can be omitted until needed if final appointment creation is transactional and quick.

Reschedule:
- preserve same appointment ID where useful
- create RESCHEDULED event with old/new times
- ensure new slot is acquired safely before releasing/committing old slot
- reminders are rebuilt

---

# 25. Audit Events

Audit at minimum:
- login security events
- clinic settings changed
- WhatsApp connection changed
- doctor created/updated/deactivated
- schedule changed
- appointment created
- appointment rescheduled
- appointment cancelled
- appointment status changed
- conversation handoff/resume
- team role changed

Audit logs are append-only through application APIs.

---

# 26. Testing Strategy

## Unit tests
Highest priority:
- slot generator
- overlap logic
- timezone/date calculations
- booking horizon
- lead time
- conversation state reducer
- menu parser
- WhatsApp payload parser
- template/window policy
- reminder time calculation
- permission matrix

## Integration tests
With real PostgreSQL/Redis test instances where possible:
- create/reschedule/cancel appointment
- two simultaneous requests for same slot: only one succeeds
- tenant isolation
- webhook duplicate handling
- queue retries
- message-status updates
- reminder invalidation after cancellation

## Contract fixtures
Keep sanitized fixtures for:
- inbound text
- button reply
- list reply
- status delivered
- status read
- failure
- unknown message type

## API E2E
- auth
- doctors
- schedules
- availability
- appointments
- inbox
- handoff

## Browser E2E
Critical journeys:
1. login
2. add doctor
3. configure schedule
4. create appointment
5. reschedule
6. cancel
7. open inbox
8. take over conversation
9. reply
10. resume bot

## Manual WhatsApp acceptance
Using Meta test/real development number:
- inbound message received
- menu sent
- booking completed
- message IDs persisted
- delivered/read update
- handoff
- staff reply
- reminder template

---

# 27. CI Pipeline

For every PR:
1. install with frozen lockfile
2. lint
3. format check
4. TypeScript typecheck
5. unit tests
6. integration tests
7. build API
8. build admin
9. Playwright critical smoke tests when environment supports it
10. migration validation

Main branch:
- build immutable deployment artifacts
- run migration deployment step
- deploy
- smoke test health endpoints

Do not merge with failing required checks.

---

# 28. Migration Rules

- Prisma migrations committed to repository.
- Never use destructive schema push in production.
- Migrations must be forward-safe.
- Large data backfills are separate controlled jobs.
- Add nullable/new columns before making code require them when doing zero-downtime migrations.
- Backup/restore process documented before real clinic onboarding.

---

# 29. Environment Variables

Example groups:

```text
NODE_ENV=
APP_BASE_URL=
ADMIN_BASE_URL=

DATABASE_URL=
REDIS_URL=

AUTH_SECRET=
TOKEN_ENCRYPTION_KEY=

META_APP_ID=
META_APP_SECRET=
META_GRAPH_API_VERSION=

SENTRY_DSN=
LOG_LEVEL=
```

Clinic-specific WABA/phone/token data should live encrypted in database when supporting multiple clinics, not as a single global environment variable.

`.env.example` contains names and descriptions only, never real secrets.

---

# 30. Deployment Plan

## Local
Docker Compose:
- PostgreSQL
- Redis

Apps run locally with documented commands.

## Initial production
Use managed infrastructure with:
- containerized NestJS API/worker
- managed PostgreSQL
- managed Redis
- hosted Next.js app
- HTTPS
- domain
- secret storage
- automated backups
- error tracking

Keep worker independently deployable from web API even if they share the same codebase.

Recommended process types:
- `api`
- `worker`

Scale independently later.

## Production readiness
- webhook URL stable and HTTPS
- readiness health check
- DB backups enabled
- Redis persistence appropriate to queue usage
- Sentry connected
- log retention configured
- alert on repeated webhook/outbound failures

---

# 31. Meta/WhatsApp Onboarding Track

This is partly engineering and partly operational.

Prepare:
- Meta business portfolio
- WhatsApp Business Account
- business phone number
- app configuration
- webhook URL
- callback verification token
- required permissions/access token
- WABA webhook subscription
- approved message templates for reminders/business-initiated notifications

Product should have a connection status page showing:
- configured/not configured
- phone number
- last webhook received
- last successful outbound
- template sync status
- test-message action
- actionable error state

Do not make the whole product depend on manual database edits for onboarding.

---

# 32. Phased Implementation Plan

## Phase 0 — Repository and engineering foundation

Deliverables:
- monorepo
- API
- admin app
- packages
- Docker Compose
- PostgreSQL
- Redis
- Prisma
- lint/format/typecheck
- test framework
- CI
- `.env.example`
- health endpoints
- base logging
- README

Acceptance:
- one command starts local dependencies
- API boots
- admin boots
- database migration succeeds
- CI green

---

## Phase 1 — Auth + tenancy + clinic configuration

Deliverables:
- users
- clinic
- memberships
- roles
- login/session
- current clinic
- clinic profile/settings
- RBAC
- tenant guards
- audit foundation

Acceptance:
- owner can login
- user can access only their clinic
- tenant-crossing API tests fail safely
- receptionist permissions differ from owner

---

## Phase 2 — Doctors, services, schedules

Deliverables:
- doctor CRUD
- service CRUD
- assignments
- weekly schedules
- breaks
- exceptions
- booking policy

Acceptance:
- admin can fully configure one clinic without editing code/database manually

---

## Phase 3 — Availability + appointment engine

Deliverables:
- availability query
- slot generation
- appointment CRUD actions
- concurrency-safe booking
- reschedule
- cancel
- status changes
- appointment events

Acceptance:
- all scheduling edge tests pass
- simultaneous booking test proves no double-booking
- cancelled slots reappear

---

## Phase 4 — Patient + WhatsApp connection foundation

Deliverables:
- patient upsert by E.164
- WhatsApp connection model
- encrypted token storage
- provider adapter
- webhook verification
- signature verification
- webhook event store
- inbound/outbound queues
- message persistence
- status updates

Acceptance:
- development number receives/sends real message
- duplicate webhook does not duplicate message/action
- sent/delivered/read/failed states update

---

## Phase 5 — Deterministic WhatsApp receptionist

Deliverables:
- conversation state machine
- root menu
- booking
- my appointment
- reschedule
- cancel
- timings
- fees
- services
- address
- reset/menu intents
- unsupported fallback

Acceptance:
- complete appointment created from WhatsApp using real availability
- stale/taken slot handled gracefully
- no business data hardcoded in bot code

---

## Phase 6 — Human inbox and takeover

Deliverables:
- conversation list
- message thread
- live inbound updates
- manual replies
- assignment
- unread
- BOT/HUMAN toggle
- handoff queue
- patient appointment context

Acceptance:
- patient requests receptionist
- bot stops
- staff replies
- patient receives message
- staff resumes bot
- no cross-tenant live event leakage

---

## Phase 7 — Reminders and templates

Deliverables:
- reminder configuration
- durable scheduled jobs
- template abstraction
- template sync/status
- 24h reminder
- optional 2h reminder
- cancellation/reschedule invalidation
- retry/failure UI

Acceptance:
- reminder sends using correct permitted message type
- cancelled appointment never receives obsolete reminder
- reschedule gets new reminder timing

---

## Phase 8 — Full admin dashboard UX

Deliverables:
- polished responsive dashboard
- appointment calendar/list
- doctors
- services
- patients
- inbox
- settings
- empty/loading/error states
- keyboard/accessibility basics

Acceptance:
- clinic can operate without database/manual developer intervention
- tablet/mobile core workflows work
- no mock data in production screens

---

## Phase 9 — Reliability, security and observability hardening

Deliverables:
- Sentry
- metrics
- structured logging
- secret redaction
- rate limits
- queue dashboards/runbooks
- backup/restore documentation
- security tests
- webhook replay tooling
- dead-letter handling

Acceptance:
- known failure modes have observable status and recovery path

---

## Phase 10 — Pilot clinic release

Pilot with one clinic.

Checklist:
- configure real clinic
- configure doctors/services
- connect WhatsApp
- approve templates
- run test bookings
- test cancellation/reschedule
- test handoff
- verify reminders
- verify data boundaries
- collect workflow feedback
- fix blockers before adding features

Do not add AI before the basic workflow is proven with real clinic usage.

---

# 33. Codex Work Packages

Codex should execute work in coherent PR-sized packages rather than one giant unreviewable change.

Suggested order:

- WP-001 Bootstrap monorepo
- WP-002 Database + Prisma foundation
- WP-003 Auth and sessions
- WP-004 Tenancy/RBAC
- WP-005 Clinic settings
- WP-006 Doctors/services
- WP-007 Schedules
- WP-008 Slot engine
- WP-009 Appointment lifecycle
- WP-010 Scheduling concurrency tests
- WP-011 Admin appointments UI
- WP-012 WhatsApp provider adapter
- WP-013 Webhook verification/signature/dedupe
- WP-014 Message persistence and status
- WP-015 Conversation state machine
- WP-016 Booking flow
- WP-017 My appointment/reschedule/cancel
- WP-018 Information/menu flows
- WP-019 Human handoff
- WP-020 Inbox UI/live events
- WP-021 Reminder engine
- WP-022 Template management
- WP-023 Dashboard analytics
- WP-024 Settings/onboarding UX
- WP-025 Security/reliability hardening
- WP-026 End-to-end pilot test suite
- WP-027 Deployment/runbooks

For each package:
1. inspect current code
2. write/update tests
3. implement
4. run relevant tests
5. run lint/typecheck
6. update API/docs if behavior changed
7. update `docs/IMPLEMENTATION_STATUS.md`
8. do not silently widen scope

---

# 34. Definition of Done

A work package is not done because the UI renders.

It is done when:
- business behavior is implemented
- backend validation exists
- authorization exists
- tenant isolation exists
- error states exist
- tests exist
- typecheck passes
- lint passes
- migrations are committed
- API contract is documented
- no secrets are committed
- no production dependency on mocks/hardcoded clinic data
- relevant logs/metrics exist for failure-prone operations

---

# 35. Release Acceptance Criteria for V1

V1 is ready for a pilot clinic only when all are true:

### Booking
- patient can book on WhatsApp
- availability is real
- double-booking is prevented
- confirmation is persisted

### Appointment management
- reschedule works
- cancellation works
- staff manual operations work

### Information
- timings/fees/services/address come from clinic configuration

### Inbox
- staff sees patient messages
- manual reply works
- human takeover works
- resume bot works

### Reminders
- templates configured
- reminder jobs durable
- cancellations/reschedules update reminders

### Reliability
- duplicate webhooks safe
- outbound statuses tracked
- failed jobs visible
- webhook signature checked

### Security
- tenant tests pass
- RBAC passes
- secrets protected
- token encryption enabled
- logs redact secrets

### Operations
- backups enabled
- health checks
- error tracking
- deployment/runbook
- pilot onboarding documented

---

# 36. Explicit V1 Non-Goals

Do not build unless the master scope is intentionally changed:
- AI diagnosis
- symptom assessment
- treatment recommendations
- prescription generation
- EMR/EHR
- lab reports
- pharmacy
- insurance
- video calling
- online payments
- marketing campaigns/broadcast manager
- advanced CRM
- multi-location UI
- patient mobile app
- voice bot
- LLM-generated free-form clinical responses

The schema may leave clean extension points, but these features must not delay the V1 receptionist.

---

# 37. V2 Candidates After Pilot Validation

Only prioritize from real usage:
- multi-location clinics
- patient intake forms
- payment links
- Google Calendar sync
- clinic calendar integrations
- follow-up recall campaigns with consent/compliance controls
- multilingual deterministic menus
- lightweight AI intent classification
- FAQ knowledge base
- voice-note transcription
- staff SLA/assignment rules
- doctor-side view
- analytics funnels
- no-show prediction
- patient web booking link

AI should be an enhancement layer, not a dependency of the booking engine.

---

# 38. Architecture Decisions to Record

Create ADRs in `docs/decisions/` for:
1. modular monolith over microservices
2. PostgreSQL source of truth
3. Redis/BullMQ jobs
4. deterministic bot state machine
5. Meta Cloud API direct integration
6. multi-tenant scoping model
7. appointment concurrency strategy
8. REST contract conventions
9. authentication/session strategy
10. live inbox transport

---

# 39. First Pilot Success Metrics

Track:
- WhatsApp conversations started
- percentage reaching booking flow
- bookings completed by bot
- booking abandonment
- handoff rate
- median receptionist response time
- cancellations
- reschedules
- reminder delivery rate
- no-show rate
- WhatsApp send failure rate
- webhook processing failure rate

Do not optimize vanity metrics before booking reliability.

---

# 40. Final Product Standard

The V1 should feel like a small, dependable clinic operating system connected to WhatsApp:

- patient messages clinic
- system knows the clinic configuration
- system knows actual doctor availability
- patient books/reschedules/cancels
- clinic sees everything immediately
- receptionist can take over anytime
- reminders are reliable
- all actions are persisted and auditable
- nothing depends on an AI model being correct
- one clinic can never see another clinic's data

That is the foundation Codex should build.


---

# Codex Repository Instructions

# AGENTS.md — Clinic WhatsApp Receptionist

## Mission
Implement the product described in `MASTER_DEVELOPMENT_PLAN.md` as a production-quality, multi-tenant clinic WhatsApp receptionist.

Read these before coding:
1. `MASTER_DEVELOPMENT_PLAN.md`
2. `CODEX_START_HERE.md`
3. `docs/IMPLEMENTATION_STATUS.md` if it exists
4. relevant ADRs under `docs/decisions/`

## Non-negotiable rules

### Scope
- Build the deterministic V1 first.
- Do not add AI/LLM dependency to booking, availability, cancellation, rescheduling, fees, or appointment state.
- Do not build diagnosis, prescriptions, EMR, labs, pharmacy, insurance, video consultation, or marketing campaigns unless scope is explicitly changed.

### Architecture
- Use a modular monolith.
- PostgreSQL is the source of truth.
- Redis/BullMQ is for durable asynchronous work.
- Business logic must not be implemented inside controllers or React components.
- WhatsApp provider details must remain behind a provider adapter.

### Multi-tenancy
- Every tenant-owned operation must be clinic scoped.
- Never trust clinic IDs supplied by the client for authorization.
- Derive clinic access from the authenticated user/membership.
- Webhooks resolve clinic from the stored WhatsApp connection.
- Add tests for tenant isolation whenever a new tenant-owned resource is introduced.

### Data
- No production feature may depend on mock/sample/seed data.
- No hardcoded doctor names, clinic names, fees, schedules, phone IDs, template names, or addresses.
- IDs from user/button payloads must be revalidated server-side.
- Store timestamps in UTC; present in clinic timezone.

### Appointments
- Never create an appointment from stale availability without a fresh transactional overlap check.
- Prevent double-booking under concurrency.
- Reschedule must be atomic from the user's perspective.
- Cancellation/reschedule must update reminder jobs.

### WhatsApp
- Verify webhook subscription correctly.
- Verify POST webhook authenticity/signature using the raw body.
- Make inbound webhook processing idempotent.
- Acknowledge valid webhook requests quickly and process business work asynchronously.
- Persist provider message IDs.
- Track sent/delivered/read/failed status.
- Respect messaging-window/template requirements through a centralized policy service.
- Do not scatter Graph API version literals throughout code.

### Human takeover
- In HUMAN mode, the bot must not keep sending automated workflow responses.
- Manual staff messages must be audited and visible in the same conversation.
- Live updates must be tenant scoped.

### Secrets/security
- Never commit secrets.
- Never log access tokens, passwords, refresh tokens, or encryption keys.
- Encrypt clinic WhatsApp access tokens at rest.
- Enforce RBAC server-side.
- Validate all API inputs.
- Keep audit trails for sensitive operational changes.

### V1 privacy boundary
- Do not intentionally add fields for diagnosis, symptoms, prescriptions, reports, or clinical notes.
- This is an appointment/communication system, not an EMR.

## Engineering quality
For every change:
- keep TypeScript strict
- prefer small focused modules
- avoid `any` unless justified
- avoid duplicated business rules
- use stable domain error codes
- include loading/empty/error UI states
- preserve accessibility basics
- use migrations, never destructive production schema push

## Testing requirements
Before declaring a work package complete:
- run relevant unit tests
- run integration tests for persistence/domain behavior
- run lint
- run typecheck
- run build for affected apps
- run E2E for critical user journey if affected

Critical domains require tests:
- scheduling
- timezone behavior
- concurrency/no double booking
- state machine
- webhook parsing/deduplication
- tenant isolation
- RBAC
- reminders
- human takeover

## Working method
Implement one coherent work package at a time using the order in the master plan.

Before editing:
1. inspect existing implementation
2. identify affected modules/data contracts
3. preserve existing working behavior
4. state any necessary architectural deviation in an ADR

After editing:
1. run checks
2. fix failures rather than ignoring them
3. update OpenAPI/contracts
4. update documentation
5. update `docs/IMPLEMENTATION_STATUS.md`

## Implementation status format
Maintain:

```md
# Implementation Status

## Current milestone
...

## Completed
- [x] WP-...

## In progress
- [ ] WP-...

## Blocked
- none

## Verification
- lint: pass
- typecheck: pass
- unit: pass
- integration: pass
- e2e: pass/not-applicable

## Next
- WP-...
```

## Definition of done
Do not mark work complete if:
- code compiles but tests are absent for critical behavior
- UI uses fake data
- a backend authorization check is missing
- a tenant query is unscoped
- webhook duplication can repeat business actions
- a double booking race remains
- secrets are exposed
- failure state is silent


---

# Codex Start Instructions

# CODEX_START_HERE.md

## Objective

Take ownership of implementing the Clinic WhatsApp Receptionist defined in `MASTER_DEVELOPMENT_PLAN.md`.

The goal is a production-quality V1, not a prototype.

## First actions

1. Read `AGENTS.md`.
2. Read `MASTER_DEVELOPMENT_PLAN.md` completely.
3. Inspect the repository before creating or replacing files.
4. If the repo is empty, begin with WP-001.
5. If implementation already exists, map it against the work packages and continue from the first incomplete dependency.
6. Create/update `docs/IMPLEMENTATION_STATUS.md`.
7. Do not introduce AI/LLM functionality in V1.

## Required implementation order

Follow dependencies; do not jump directly to chatbot UI.

### Foundation
- WP-001 Bootstrap monorepo
- WP-002 Database + Prisma foundation
- WP-003 Auth and sessions
- WP-004 Tenancy/RBAC
- WP-005 Clinic settings

### Scheduling core
- WP-006 Doctors/services
- WP-007 Schedules
- WP-008 Slot engine
- WP-009 Appointment lifecycle
- WP-010 Scheduling concurrency tests
- WP-011 Admin appointments UI

### WhatsApp core
- WP-012 WhatsApp provider adapter
- WP-013 Webhook verification/signature/dedupe
- WP-014 Message persistence and status
- WP-015 Conversation state machine
- WP-016 Booking flow
- WP-017 My appointment/reschedule/cancel
- WP-018 Information/menu flows

### Staff operations
- WP-019 Human handoff
- WP-020 Inbox UI/live events

### Notifications
- WP-021 Reminder engine
- WP-022 Template management

### Product completion
- WP-023 Dashboard analytics
- WP-024 Settings/onboarding UX
- WP-025 Security/reliability hardening
- WP-026 End-to-end pilot test suite
- WP-027 Deployment/runbooks

## Execution behavior

For each WP:

1. Inspect relevant code and current tests.
2. Write a concise implementation plan.
3. Add or update schema/contracts first where required.
4. Implement backend domain behavior.
5. Add authorization and tenant enforcement.
6. Implement frontend only after API contract is stable enough.
7. Add tests.
8. Run lint/typecheck/tests/build.
9. Fix failures.
10. Update `docs/IMPLEMENTATION_STATUS.md`.
11. Continue to the next WP unless genuinely blocked by an external credential/approval requirement.

External Meta credentials must not block development of the rest of the system:
- implement provider interfaces
- use sanitized webhook fixtures in tests
- document exactly what real credentials/action are needed for live acceptance
- do not fake a successful production connection

## Hard constraints

- No hardcoded clinic/business data.
- No production mock data.
- No cross-tenant data access.
- No double booking race.
- No raw Meta API calls from random business modules.
- No secrets in source.
- No AI in appointment decision paths.
- No swallowing errors.
- No infinite retry loops.
- No giant single-file implementation.
- No microservices in V1.
- No medical-record scope creep.

## UX expectation

The admin UI should be clean, fast, responsive, and operational rather than decorative.

Every screen needs:
- loading state
- empty state
- error state
- success feedback for mutations
- disabled/submitting state
- responsive layout

Priority:
1. usability
2. consistency
3. accessibility
4. visual polish

## Stop conditions

Only stop implementation for:
- missing external credential that is truly required for the next live-only verification step
- ambiguous destructive migration affecting existing real data
- a scope conflict that cannot be safely resolved from the master plan

Otherwise make the safest reasonable implementation decision, document it, test it, and continue.

## Final V1 validation

Before declaring V1 complete, demonstrate with tests and documented manual acceptance:

1. Clinic owner can log in.
2. Clinic cannot access another clinic.
3. Doctor/service/schedule can be configured.
4. Availability is calculated from real configuration.
5. Concurrent same-slot booking cannot create two appointments.
6. Patient inbound WhatsApp message is received and persisted.
7. Menu flow works.
8. Patient can book.
9. Patient can reschedule.
10. Patient can cancel.
11. Timings/fees/services/address come from configuration.
12. Patient can request a receptionist.
13. Bot stops in HUMAN mode.
14. Staff can reply from inbox.
15. Staff can resume bot.
16. Delivery/read/failure statuses update.
17. Reminder jobs survive process restart through durable queue state.
18. Cancel/reschedule invalidates obsolete reminders.
19. Approved template path is used when required for business-initiated messaging.
20. Admin UI works without seed/mock data.
21. Logs contain correlation context without leaking secrets.
22. Health/readiness checks work.
23. Backup/deployment/runbook exists.
24. CI is green.

When all are satisfied, prepare a concise release summary with:
- architecture
- implemented modules
- migrations
- environment variables
- deployment instructions
- Meta onboarding steps still requiring real business credentials
- known limitations
- recommended pilot checklist

