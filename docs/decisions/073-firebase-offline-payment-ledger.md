# ADR 073 — Native offline payment ledger

Status: accepted and locally verified.

Preserve the three retained platform payment contracts and shared input/output
schemas. This records payments received offline; no payment provider, charge,
refund or subscription extension is introduced. PostgreSQL remains available.

Store immutable payment records in server-only `payments`, with clinic-scoped
idempotency claims under each clinic. Only a currently authorized platform owner
can list, read or record payments. Validate the current clinic and optional
subscription association/currency before committing. Resolve public clinic,
subscription/plan and staff names from current references, matching retained SQL
serialization. Keep native UID and idempotency metadata private.

Use one conditional commit for the payment, idempotency claim, clinic fence and
platform audit event. Repeated identical requests return the existing payment;
changed details conflict. Current identity/session and clinic/subscription reads
participate in commit preconditions, including cross-instance contention.

List with bounded Firestore queries ordered by paidAt, createdAt and UUID, all
descending. Register the composite indexes for all supported filter combinations.
Use the retained UUID cursor and exact inclusive paid-date filters. Do not scan
the full ledger to implement filtering. A missing cursor returns an empty page.

Verify real emulator persistence, tenant/subscription isolation, platform RBAC,
concurrent idempotency, currency and date constraints, pagination and HTTP
contracts. Update OpenAPI and parity tracking, and run the exported Functions
runtime before local completion. Cloud indexes/IAM/cost/Node24 and browser
acceptance remain commissioning gates.

Verification: native payments/billing integration 22/22; final payments 12/12;
retained SQL payments 5/5 after 32 fresh migrations. Workspace unit tasks 17/17,
lint 20/20, typecheck 24/24, build 12/12 and parity guard 6/6 pass. Exported
Functions runtime verifies all three payment routes, request deduplication,
authority revocation and prior journeys with live providers disabled. The local
runtime uses Node26; cloud Node24 acceptance remains pending.
