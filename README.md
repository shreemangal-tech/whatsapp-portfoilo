# WhatsApp Portfolio

**In active development — personal business WhatsApp receptionist**

One business owner, one booking calendar, one connected WhatsApp Business number per tenant. Intended for executives, independent consultants, freelancers, and solo salon professionals. Separate businesses remain isolated from each other.

This repository started as an import of [Clinic WhatsApp Receptionist](https://github.com/shreemangal-tech/clinic-whatsapp-receptionist). It **is not yet a complete or production-ready WhatsApp Portfolio application**. Clinic-specific flows and labels are being replaced in small verified steps.

## V1 features (target)

- Secure owner login and tenant-specific business profile
- Business name, owner identity, type, about text, public contact
- Single-owner meetings, availability and booking policy
- WhatsApp menus and inquiry capture, with optional OpenRouter matching for business questions
- Leads, owner inbox, human takeover and manual responses
- Confirm/reschedule/cancel meeting and reminders
- Minimal owner workspace: Today, Inbox, Calendar, Settings
- Meta WhatsApp Cloud API connection and verification

## Current implementation (code-only checkpoint, 10 November 2026)

- Owner-only PostgreSQL business-profile GET/PATCH, with audit events and validated identity, contacts, location and timezone.
- PostgreSQL single-owner calendar APIs for meeting types, approval modes, working hours, breaks, blocked dates, available slots and conflict-safe decisions.
- Owner **Business profile** and **Availability & meetings** editors inside Settings; calendar requests and decisions inside the owner workspace.
- Explicit meeting status messages containing the date, time and timezone only. No Google Meet, Zoom or external calendar dependency; the owner can copy customer-facing text from the calendar.
- Tenant-scoped inquiry APIs with a proposed per-message event log and fresh case when a previous inquiry is closed. The migration must be applied before the new persistence model is usable.
- Deterministic, non-AI WhatsApp menu and booking conversation connected to the inherited signed webhook and existing outbound queue. It offers meeting-type/date/slot selection, a customer name step, idempotent booking, and confirmation/pending replies with local date and time only. Business inbound messages append to the PostgreSQL inquiry-event log.
- Owner meeting decisions queue plain-text customer notifications using the existing WhatsApp outbound service when policy permits. Outside the 24-hour customer-service window the API reports that an approved utility template or manual follow-up is required; no restricted message is sent.
- **Still open:** business opt-in/onboarding for tenants without a profile or calendar row, approved utility-template fallback, durable status-specific delivery retry, persistent reminders, and complete integration/production verification.

The imported clinic functionality still exists. The new portfolio feature branch is untested by owner request; it is **not production accepted**. Read [Implementation status](docs/portfolio/IMPLEMENTATION_STATUS.md) for current blockers and next work.

## Technical layout

The monorepo contains Next.js admin (`apps/admin`), NestJS API (`apps/api`), Prisma/PostgreSQL (`packages/database`), shared contracts, and inherited Firebase functions. New booking/profile/inquiry work on the NestJS side uses PostgreSQL; the inherited Firebase path remains for compatibility and is not silently migrated.

## Local development

Requirements: Node.js 24+, pnpm 11+, Firebase emulator tooling and/or the inherited Docker test dependencies.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Consult existing [Receptionio setup notes](docs/PROJECT_STRUCTURE_AND_HOSTING_GUIDE.md) for the inherited runtime. Do not enable real Meta sending or production Firebase without validated credentials and pilot testing.

## OpenRouter for business questions

Set `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` in the private environment for
the PostgreSQL API and WhatsApp worker. Apply Prisma migrations before restarting
those services. In **Settings → Questions & replies**, publish your business
answers, enable **AI replies**, and publish the setting.

The worker asks OpenRouter to choose among the business's published answers and
public profile facts for an unmatched text question. Direct matches and booking
commands use the existing flow. If OpenRouter cannot select an answer, the app
uses the configured fallback and marks the conversation for owner follow-up.

## Security rules

- Enable OpenRouter per business. Keep API keys out of the browser, Git and logs.
- No patient/clinical data collection beyond the inherited operational records during migration.
- No cross-tenant access, duplicate bookings, or fake WhatsApp CONNECTED statuses.
- Do not commit secrets or use sample/seed records in production logic.
