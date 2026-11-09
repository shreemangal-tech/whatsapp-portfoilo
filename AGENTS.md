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
