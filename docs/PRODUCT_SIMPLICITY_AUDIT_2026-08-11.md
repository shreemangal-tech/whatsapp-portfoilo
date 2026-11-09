# Product Simplicity Audit — 2026-08-11

## Executive verdict

The implementation is inside the deterministic V1 scope and its core architecture is appropriate: a modular monolith, PostgreSQL as the source of truth, BullMQ/Redis for durable work, provider-isolated WhatsApp code, server-side RBAC, and clinic-scoped persistence. No booking or appointment decision depends on an LLM, mock data, or a hardcoded clinic, doctor, service, fee, phone ID, template name, or address.

The main product risk was not missing infrastructure. It was operational clarity in the admin UI: setup readiness was incomplete, owner-only work could appear actionable to an admin, dense catalog controls obscured the useful summary, mobile navigation relied too heavily on icons, and the dashboard gave seven metrics equal visual weight. These issues have been corrected in the first simplicity work package.

## Scope and document review

The master plan, start guide, implementation status, every ADR, and every Markdown file under `docs/` were reviewed. The authority order remains:

1. `MASTER_DEVELOPMENT_PLAN.md` for product scope and work-package order.
2. `AGENTS.md` for non-negotiable implementation rules.
3. `docs/IMPLEMENTATION_STATUS.md` for current completion and verification evidence.
4. `docs/decisions/` for accepted architectural decisions.
5. Feature and operations documents for detailed behavior.

The overlapping WhatsApp reports are historical evidence, not separate competing product plans. `docs/whatsapp/booking-flow.md` was corrected to the actual Meta/code limit of 10 interactive-list rows; the previous 30-date wording was stale.

## Module review

| Area                              | Review result                      | Simplicity or safety decision                                                                                                                                                                |
| --------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication and sessions       | Appropriate                        | Password hashing, rotating refresh sessions, server-side guards, and secret-safe errors remain necessary infrastructure.                                                                     |
| Tenancy and RBAC                  | Appropriate                        | Clinic access is derived from authenticated memberships. Client clinic headers select among authorized memberships; they do not grant access. Tenant isolation tests exist.                  |
| Clinic settings                   | Corrected                          | Setup now reports six real readiness conditions for owners and only the four actionable conditions for admins. Timezone and currency wording is configurable rather than India-only.         |
| Doctors, services, and schedules  | Corrected                          | Cards are read-first. Assignment, schedule, edit, and deactivate controls stay behind one explicit manage disclosure. Transactional clinic-scoped assignment logic remains.                  |
| Availability and appointments     | Appropriate                        | UTC storage, clinic-time presentation, fresh transactional overlap checks, atomic rescheduling, state-machine rules, and reminder synchronization are essential rather than overengineering. |
| Patient records                   | Appropriate                        | Limited to operational identity, contact, appointment history, and conversation history; no clinical/EMR fields were introduced.                                                             |
| Dashboard and navigation          | Corrected                          | Four action-oriented metrics are prominent; completed/cancelled/no-show are one compact outcome row. Mobile navigation has visible text labels.                                              |
| Inbox and human takeover          | Appropriate                        | One conversation view, visible delivery state, audited manual messages, tenant-scoped live events, and bot suppression in HUMAN mode match the V1 safety boundary.                           |
| Deterministic WhatsApp automation | Appropriate                        | Signed interaction payloads, server-side revalidation, state machines, list limits, idempotency, and provider adapters prevent stale or forged booking actions.                              |
| Webhook and outbound processing   | Appropriate                        | Raw-body signatures, fast acknowledgement, durable queues, deduplication, provider message IDs, and lifecycle status tracking are required production controls.                              |
| Reminders and recovery            | Appropriate                        | Central policy, durable jobs, reconciliation, replay, and scoped retention are justified because silent messaging failure is a Definition-of-Done failure.                                   |
| Platform-owner tools              | Appropriate with strict separation | Technical WABA/template/provisioning work stays outside clinic staff UI and routes. Clinic staff see only plain operational capabilities.                                                    |
| Contracts and validation          | Appropriate                        | Shared Zod contracts prevent UI/API drift and all inputs remain validated. No `any` was found in production handwritten TypeScript.                                                          |
| Database and migrations           | Appropriate                        | Tenant keys, constraints, audit records, encrypted credentials, and migrations support the stated correctness requirements. No production feature depends on seeds.                          |
| Deployment and operations         | Appropriate                        | Health, metrics, backup/restore, credential rotation, incident, queue recovery, and least-privilege guidance are production necessities.                                                     |

## Hardcoding classification

The repository scan found no production hardcoding of tenant data or provider identifiers. The remaining constants are intentional and configurable:

- `Asia/Kolkata` and `INR` are India-first onboarding defaults/options, not persisted assumptions; owners can select other supported values.
- `v23.0` is one centralized fallback in WhatsApp configuration and can be overridden by `WHATSAPP_GRAPH_API_VERSION`.
- `localhost` values are development fallbacks for local API/Redis operation, not tenant data.
- Clinic Reception is product branding, not a clinic identity.

## Complexity decisions

Large admin components and the global stylesheet are a maintainability concern, but a broad rewrite would add regression risk without making the receptionist workflow immediately clearer. Future changes should extract focused feature sections when those files are next modified, while preserving the current contracts and behavior. Business rules must continue to move into domain services or tested view helpers, never into controllers or React rendering.

## External guidance used

The changes follow WCAG 2.2 guidance for consistent navigation and identification, clear labels, predictable interaction, and visible error/status information. They also follow the NHS service-manual principle that staff services should be user-centred and consistent. WhatsApp interactive-list behavior was checked against Meta's official WhatsApp Business Platform collection.

## Remaining acceptance work

- Complete a fresh real patient booking from menu through confirmation after the 10-row date-list correction.
- Verify the resulting appointment and reminders in the admin UI.
- Complete the pilot checklist with the real clinic WABA/phone and production callback.
- Continue small, evidence-led UI simplification packages; do not add new V1 domains or replace deterministic workflows with AI.
