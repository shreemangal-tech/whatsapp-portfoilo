# WhatsApp Portfolio — non-AI implementation work packages

Repository: `shreemangal-tech/whatsapp-portfoilo`.
Starting point: imported Receptionio Firebase branch, 2026-11-09.
Implementation branch: `feature/personal-business-portfolio-v1`.

## Execution and dependencies

| WP    | Deliverable                                                                                       | Proof                                                                |
| ----- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| P-001 | New product scope, safe reuse inventory, route/feature mapping, new status tracking               | Reviewed architecture; source remains working                        |
| P-002 | Business identity/profile/settings and owner-only tenant model                                    | Validated API contracts, secure read/write, isolation tests          |
| P-003 | Single-owner booking resource, meeting types, owner hours/breaks/exceptions, three approval modes | No other owner selection; idempotent setup; concurrency tests        |
| P-004 | Deterministic WhatsApp menu, profile Q&A from saved fields, simple inquiries                      | Meta fixture tests, webhook dedup, signed actions, handoff           |
| P-005 | Inquiry storage, status workflow, notifications, inbox linkage                                    | Persisted leads, idempotency, tenant isolation, audits               |
| P-006 | Four-tab responsive owner dashboard and four-step onboarding                                      | E2E login/profile/hours/WhatsApp/inquiry/booking; empty/error states |
| P-007 | Booking reminders, cancellation/reschedule, human reply, connection state recovery                | Delivery/template policy, retry, stale reminder, failure tests       |
| P-008 | Pilot/security/reliability/release: deployments, metrics, QA, copy review                         | Lint/typecheck/build/unit/integration/E2E + live Meta pilot          |

Work in dependency order. Do not claim V1 finished before P-002–P-008 pass.

## API/domain design

- Profile: authenticated `GET/PATCH /api/v1/business/current`; no user-selectable tenant override; fields ownerDisplayName, businessName, businessType, description, publicPhone, publicEmail, website, address, timezone.
- Booking settings: `GET/PUT /api/v1/business/current/booking-policy`; meeting types, policy mode, buffers, scheduling hours.
- Inquiries: `GET /api/v1/inquiries`, `GET/PATCH /api/v1/inquiries/:id`; tenant scope, filter/status, no cross-account access.
- Owner only one resource; enforce uniqueness in server-side transaction, not front-end form.
- Native Firestore data: choose a versioned, scoped `clinics/{clinicId}/...` layout with IDs and access checks; make current clinic profile compatible with old records. No uncontrolled nested collection scans.
- Stable API schemas in `packages/contracts`. Update OpenAPI/contracts alongside implementations.
- Existing webhook adapter remains the only Meta entry point. Business inquiries use its validated inbound and durable worker; never a second webhook.

## 4-tab UI

- **Today**: upcoming meetings, unhandled inquiries, unread chats, connection warning.
- **Inbox**: conversations, reply, takeover, enquiry context and lead status.
- **Calendar**: day/week, meeting types, approve/reject, reschedule/cancel, hours.
- **Settings**: owner/business profile, services, availability, WhatsApp connection/test, reminders.

Onboarding: profile → hours & booking policy → connect WhatsApp → test & activate.

## Test matrix

1. Owner A cannot read/edit owner B profile, inquiry, message or booking.
2. Two concurrent setup attempts create one booking resource.
3. Two customers cannot book/approve the same interval.
4. Pending approvals cannot be presented as confirmed; recheck availability before approval.
5. Inquiries survive duplicate webhooks, retry/restart and owner handoff.
6. Booking/lead actions do not occur in HUMAN takeover mode.
7. Invalid/expired signed interactive choices never mutate state.
8. Time zones, weekends, breaks, lead times, closed dates, DST, reminders.
9. Wrong Meta signature, unregistered number and partial setup cannot mark CONNECTED.
10. No runtime LLM/API calls, hidden AI dependency or production fixtures.

## Current checkpoint

- P-001: scope and migration workplan created.
- P-002–P-008: not yet implemented or verified in this branch.
- Base application is a copied clinic product, not a production-ready business portfolio yet.

## Architecture decision — PostgreSQL (2026-11-10)

The owner explicitly chose **PostgreSQL, not Firebase**, for the new personal-business portfolio. Implement P-003 and subsequent new business-domain persistence in the existing `apps/api` NestJS + `packages/database` Prisma/PostgreSQL stack. Reuse `infra/docker/compose.yaml`, existing authentication and WhatsApp provider/webhook where compatible; do not introduce a second webhook or new AI dependency.

- Keep existing Firebase/Receptionio code intact until equivalent PostgreSQL behavior has been verified; do not silently remove or migrate live records.
- Create exactly one booking calendar per business with a unique database constraint; enforce business membership/OWNER authorization on every read and mutation.
- Use PostgreSQL transactions and database-enforced collision protection for simultaneous requests; recheck availability when approving pending bookings. Never label pending requests confirmed.
- Persist meeting types, weekly hours, breaks, exceptions and booking modes in PostgreSQL, with timezone-aware UTC timestamps for appointments.
- Add Prisma migration, NestJS endpoints, owner UI, and PostgreSQL integration/concurrency/isolation tests before claiming P-003 complete.
- Existing Firebase emulator checks remain regression checks for the legacy app during migration, not proof that the new PostgreSQL implementation works.
