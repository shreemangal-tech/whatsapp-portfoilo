# Native offline payment ledger

The native backend implements the three retained platform payment operations:

- `GET /api/v1/platform/payments`
- `GET /api/v1/platform/payments/:paymentId`
- `POST /api/v1/platform/clinics/:clinicId/payments`

Only a current platform owner can use these routes. Clinic-owner access does not
grant payment administration. Every write validates the clinic, optional current
subscription association, currency, amount and date constraints. Payment recording
does not extend a subscription, change its price, or charge a payment provider.

One conditional commit stores the immutable payment, a clinic-scoped request
claim, a clinic fence and `PLATFORM_PAYMENT_RECORDED` audit event. Concurrent
requests using the same key and details return the same payment; changed details
return `PAYMENT_IDEMPOTENCY_CONFLICT`. UUID input casing is normalized to preserve
PostgreSQL UUID equality. Audits include the server's request identifier.

Responses use the shared retained schemas and current clinic/staff/subscription/
plan references. Internal Firebase UIDs and idempotency metadata are omitted.
Lists support clinic, subscription, method and inclusive paid-date filters,
ordering by paidAt/createdAt/UUID descending. Queries read at most limit + 1
payment rows, up to 101, before joining public references. All eight filter/index
combinations are registered. Missing cursor records return an empty page.
Firestore rules deny direct client access; API authorization remains mandatory.

Persistence verification passes 22 cases across payments and retained billing
(29.27s). Final payment verification passes all 12 cases (11.28s), including
independent Firestore-client contention, one audit per request, clinic-scoped keys,
foreign subscription denial, currency defaults/mismatch, subscription state
preservation, current authority/revocation, input validation, tie pagination,
inclusive timestamp boundaries, private-field exclusion and the HTTP contracts.
The retained PostgreSQL payment suite passes 5/5 (26.46s) after all 32 migrations
are applied to the fresh disposable database. Its test containers were removed;
the user's existing database is unchanged.

Workspace unit tasks 17/17, lint 20/20, typecheck 24/24, build 12/12 and six parity
guard cases pass. Exported Functions runtime verifies create/list/detail, request
deduplication, authority revocation and prior journeys with live providers
disabled. The local runtime uses Node26; deployed Node24 acceptance is pending.

See ADR073 and [current API comparison](CURRENT_API_PARITY.md). Cloud indexes,
IAM/cost/Node24 and browser commissioning remain release gates.
