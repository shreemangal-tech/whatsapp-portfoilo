# WhatsApp Portfolio

**In active development — non-AI personal business receptionist**

One business owner, one booking calendar, one connected WhatsApp Business number per tenant. Intended for executives, independent consultants, freelancers, and solo salon professionals. Separate businesses remain isolated from each other.

This repository started as an import of [Clinic WhatsApp Receptionist](https://github.com/shreemangal-tech/clinic-whatsapp-receptionist). It **is not yet a complete or production-ready WhatsApp Portfolio application**. Clinic-specific flows and labels are being replaced in small verified steps.

## V1 features (target)

- Secure owner login and tenant-specific business profile
- Business name, owner identity, type, about text, public contact
- Single-owner meetings, availability and booking policy
- Deterministic WhatsApp menus and inquiry capture (no AI or LLM)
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
- Pure deterministic WhatsApp menu copy, without AI. **The menu and inquiry adapter are not connected to the verified inbound webhook/automatic customer-booking flow yet. Customer-facing WhatsApp sending, persistent reminders and delivery/retry verification remain open.**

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

## Security rules

- No AI integration in V1.
- No patient/clinical data collection beyond the inherited operational records during migration.
- No cross-tenant access, duplicate bookings, or fake WhatsApp CONNECTED statuses.
- Do not commit secrets or use sample/seed records in production logic.
