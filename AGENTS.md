# AGENTS.md — WhatsApp Portfolio

## Mission

Build the **single-owner personal business WhatsApp receptionist** defined by:
1. `docs/portfolio/PRODUCT_SCOPE.md`
2. `docs/portfolio/IMPLEMENTATION_PLAN.md`
3. `docs/portfolio/IMPLEMENTATION_STATUS.md` (once created)
4. relevant existing architecture decisions under `docs/decisions/`

The legacy `MASTER_DEVELOPMENT_PLAN.md` and `CODEX_START_HERE.md` describe the imported *clinic* product, and are historical reference only. **Do not follow their clinic-specific feature scope over the new portfolio scope.**

## Product invariants

- Business owners can opt into OpenRouter for unmatched text questions. It selects published business facts, while the existing calendar and booking flow handle availability and decisions. Keep OpenRouter credentials server-side.
- One bookable owner/resource per business tenant; no selectable doctors/team calendars/token queue.
- Many isolated businesses supported. Do not confuse one-to-one scheduling with single global tenant.
- Reuse existing secure authentication, provider adapter, webhook ingestion, durable delivery, messaging policy and scheduling safety.
- Use PostgreSQL for current Portfolio work. Preserve the inherited Firebase and clinic paths.
- Client business/clinic ID is only a selector verified against authenticated membership.
- Owner-only profile and booking controls enforce permissions server-side.
- Inquiries are distinct from bookings, and never silently create an appointment.
- Booking confirmation/approval always rechecks overlap in a transaction; concurrent duplicate bookings must be impossible.

## Required engineering standards

- TypeScript strict; Zod at API boundaries; no production mocks/hardcoded business facts.
- Keep controllers/routes thin, business rules in focused services.
- Raw Meta webhooks remain signed, deduplicated and queued. No second ad hoc webhook.
- Respect 24-hour messaging windows and approved templates, including consent requirements.
- Secrets never logged or committed. Encrypt Meta credentials at rest.
- Audit mutations, isolate tenant reads/writes, use UTC timestamps plus owner's IANA timezone.
- Robust loading, error and empty states; responsive and accessible owner UI.
- No unsolicited marketing broadcasts or hidden automations.
- Add tests covering authorization, transactions, idempotency, concurrency, cancellation and live behavior.
- Every code package must pass formatting, lint, typecheck, unit, emulator/integration, build and relevant browser journeys before completion is claimed.
- No destructive migrations. Never change the original Receptionio repo.

## Work order

Complete `P-001` through `P-008` in `docs/portfolio/IMPLEMENTATION_PLAN.md`; track actual verification in `docs/portfolio/IMPLEMENTATION_STATUS.md`. If a work package is incomplete, report it as incomplete. External Meta/Firebase credentials are only needed for final live acceptance, not for implementing local deterministic behavior.

## Definition of done

V1 can only be declared ready after login; business profile; single-owner calendar; inquiry flow; appointments; owner inbox; WhatsApp connection; reminders; tenant security; failure recovery; CI; emulator; browser E2E; and real pilot verification are each demonstrated. Do not equate an attractive UI, plan, partial PR or compiling code with a complete product.
