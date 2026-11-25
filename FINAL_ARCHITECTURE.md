# Actual architecture — integration work in progress

This describes the current repository, including explicit unintegrated pieces. The target consolidated draft remains in the original architecture ZIP; the target is not claimed implemented here.

## Production conversation path

```mermaid
flowchart TD
  A[Existing Meta raw-byte signed webhook] --> B[Persist and deduplicate WebhookEvent]
  B --> C[BullMQ webhook wakeup]
  B --> R[Received-event recovery scanner]
  R --> C
  C --> D[Optional existing contextual planner outside transaction]
  D --> E[Tenant-scoped webhook transaction]
  E --> F[Contact and conversation projection]
  F --> G[Existing portfolio or inherited clinic automation]
  G --> H[Deterministic booking/inquiry/workflow mutations]
  H --> I[Stage outbound Message and commit]
  I --> J[Existing outbound queue and dispatcher]
  J --> K[Claim persisted send attempt]
  K --> L[Optional existing OpenRouter preparation and verification]
  L --> M[Final attempt check and provider dispatch]
  L --> N[Configured recovery or failed message with owner case]
  M --> O[Persist provider acceptance separately]
  O --> P[Existing signed status webhook]
  P --> Q[Monotonic delivered/read status and reconciliation]
  J --> U[Scan stale unresolved SENDING attempts]
  U --> V[UNCERTAIN: visible diagnostic, no automatic resend]
  V --> P
```

The final attempt check and stranded-send scan are the current integration change under verification. The external send cannot be atomically committed with PostgreSQL. Once provider I/O has started, a takeover, timeout or worker crash cannot recall it; definitive callbacks may resolve uncertainty later. No uncertain outcome grants automatic resend permission.

The existing planner and post-commit OpenRouter preparation are still distinct reasoning stages. Durable input grouping and one unified V2 analyzer are not yet the active production flow.

## Data ownership and actions

`clinicId` is retained as the compatibility tenant key. Each business has one owner calendar; many isolated businesses remain supported. Authenticated membership establishes tenant context for owner routes. Webhooks resolve the connection and revalidate stored tenant/connection identity. Business inquiries remain separate from meetings. `PortfolioMeetingsService` and the existing scheduling engine enforce policy, timezone, notice, horizon, duration and buffers. PostgreSQL exclusion protects confirmed intervals; pending requests do not reserve them. Meeting notices use the existing durable outbox and template checks.

PostgreSQL stores events, messages, conversations, inquiries, calendar, attempts and notices. Redis/BullMQ supplies wakeups; event and outbound recovery use database records. The new partial recovery index selects unresolved SENDING rows without indexing historical deliveries.

## Memory, objectives and context

The active legacy planner/automation still uses `botContextJson` for workflow and customer context, and the existing asynchronous lead worker updates inquiry intelligence. Separate staging storage exists for `ConversationTurn`, ordered `ConversationTurnInput`, `CustomerMemoryFact`, `CustomerMemoryTombstone`, `ResponseObligation` and `PortfolioObjectiveEvidence`. Objectives reuse `PortfolioInquiry`; there is no competing writable CRM lifecycle.

`DurableTurnStore` supports staged grouping, claims, leases, renewal and fencing. `ContextBuilder` reads scoped published knowledge, active inquiries, obligations, memory/conflicts, workflow and recent two-sided delivered dialogue. `ObjectiveHistorySearch` performs scoped SQL lexical retrieval. These are not wired into the production ingress/analyzer/send path. Historical retrieval is also not connected to the ContextBuilder. Staging retraction fails closed on tombstones but does not implement complete legacy erasure.

Rehearsal and shadow plans remain explicitly unauthorized for delivery. Their digests establish integrity, not semantic truth, server permission or external action authority. A production frozen plan, atomic actions/memory/obligations/outbox commit and receipt-linked obligation completion are still required.

## Owner control and interface

Existing BOT/HUMAN runtime control and `automationRevision` guard owner takeover. A staged policy derives HUMAN_PENDING/HUMAN_ACTIVE, and read receipts inspect manual control; full configured self-service/typing and pre-send takeover acceptance remain open. The current inbox update distinguishes UNCERTAIN delivery from an indefinitely sending message. It exposes a diagnostic without introducing a resend button.

The default-off Leads/Memory preview remains read-only. Authorized corrections/deletion, evidence drill-down, pagination and complete audit history remain to be integrated. Versioned operational-copy publishing and a single final provenance gate are also unfinished.

## Deployment boundaries

Local verification uses `portfolio_completion_test`, Redis database 14 and deterministic providers. Production/preview databases and running preview containers are untouched. The baseline API Docker image built and passed readiness under a non-root UID; subsequent code requires its own container validation. No live Meta/OpenRouter performance or privacy certification follows from local fixtures. BSUID-only routing remains disabled pending actual Cloud API/account verification. The phone path and existing webhook URL/configuration are preserved.

Hosted GitHub jobs are blocked before execution by account billing/spending settings. Production release still requires all phase gates, complete security/erasure/provenance integration, full browser/container checks, measured provider evaluation and an explicitly approved pilot/cohort rollout with tested drain/reconciliation rollback.

## Unmatched receipt recovery (current checkpoint)

The existing ingress recovery timer now also scans persisted FAILED/OUTBOUND_MESSAGE_NOT_FOUND Meta status events with a separate bounded cursor. It replays only validated, now-correlatable events through the existing webhook queue/processor. Known provider IDs take precedence; opaque IDs require an unbound outbound message for the same tenant, channel and recipient. Correlation is repeated after the message lock. Scoped purge references permit receipt retirement without recreating customer data. No second webhook or send path is introduced. Final broad verification for this checkpoint is pending.

## Connected V2 runtime checkpoint — 25 November 2026 (uncommitted)

This section supersedes earlier descriptions of all turn/context components as disconnected. The worktree now connects the existing signed ingress to explicit V2 admission, PostgreSQL grouping recovery, admitted-only fenced claims, ContextBuilder and scoped SQL historical retrieval, metered analyzer/independent verifier, atomic current-span obligations and exact-text frozen reply/outbox, the existing outbound processor with transactional pre-send provenance/revision validation, and monotonic receipts that resolve obligations and complete fully delivered turns. No second webhook or sending adapter was added. Existing tenants remain on V1 unless a persisted routing pin selects V2; only synthetic fixture tenants were pinned during these tests.

Actual local evidence includes 111 integration tests across webhook/outbound/turn suites before the latest history additions, 12 turn/model tests including multiple-envelope completion, five valid/invalidation frozen-reply cases, and 17 history/turn tests after SQL retrieval integration. Provider/model responses are deterministic fixtures; no live model quality, Meta pilot, production role isolation or production cutover is established. Whole-workspace sequential verification is active and this source is not yet a committed release candidate.

P1/P2 remain incomplete: typed actions and explicit booking confirmation, full evidence-backed memory writes/corrections, complete legacy erasure, historical references/quotes/objective disambiguation, bounded partial repair, owner obligation management, operational-copy approval, preview parity, RLS roles/gateway and safe drain/cutover are open. P3 held-out multilingual/live performance/cost and rollout acceptance also remain open. The pipeline currently supports a verified informational reply vertical slice and accountable deferral; this does not replace the full requested scope.
