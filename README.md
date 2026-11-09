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

## Current implementation

- The inherited Receptionio platform provides existing authentication, Meta connection, webhook, inbox, scheduling, and safety infrastructure.
- **New:** Firebase-native business profile `GET/PATCH /api/v1/business/current`, owner-only audited persistence, shared Zod contracts, and a business settings form.
- **Not done:** single-owner provisioning, business inquiry capture, new four-tab shell, personal-business WhatsApp copy and live production acceptance.

Progress and acceptance plan:

- [Product scope](docs/portfolio/PRODUCT_SCOPE.md)
- [Implementation work packages](docs/portfolio/IMPLEMENTATION_PLAN.md)

## Technical layout

The copied monorepo currently contains Next.js admin (`apps/admin`), Firebase-native functions (`apps/firebase-functions`), legacy NestJS API (`apps/api`), shared Zod contracts, Prisma/PostgreSQL and deployment assets. **Firebase-native is the new product target**; the legacy implementation remains untouched until an explicit deprecation/migration decision.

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
