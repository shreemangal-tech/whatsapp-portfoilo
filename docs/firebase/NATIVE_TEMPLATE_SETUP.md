# Native configured template setup

This implements the template creation/setup dependency of FB-WHATSAPP-011H3B
under ADR050. PostgreSQL and its synchronous setup API remain available. Native
approved staff template dispatch is locally verified separately under ADR051; see
[staff template sends](NATIVE_TEMPLATE_SENDS.md).

## Routes

All routes require a current authenticated Platform Owner. Operational setup also
requires an active entitled clinic and a ready claim-verified current connection.

| Method | Route                                                                         | Result                                            |
| ------ | ----------------------------------------------------------------------------- | ------------------------------------------------- |
| POST   | `/api/v1/platform/clinics/:clinicId/whatsapp/message-options/:optionId/setup` | Strict `{}`; **202** redacted operation           |
| GET    | `/api/v1/platform/clinics/:clinicId/whatsapp/template-setups/:id`             | Scoped operation/review metadata                  |
| POST   | `/api/v1/platform/clinics/:clinicId/whatsapp/template-setups/:id/reconcile`   | Password-confirmed settled-outcome receipt/review |

Native clients poll review until terminal, then refetch options/evidence. Setup is
idempotent for the current option/configuration/connection. Replaying a completed
operation returns its receipt, not a fresh approval claim. Use the catalogue
refresh action for newer provider status. Existing SQL clients are not switched.

CHECKING means fresh provider catalogue/configuration checks are pending.
DISPATCHING records an external request lease before POST. CONFIRMED records an
acknowledgement and waits for a real catalogue refresh. SUCCEEDED means creation
or existing-asset setup settled, **not** that Meta approved a message. Result is
EXISTING, CREATED or RECONCILED. FAILED/SUPERSEDED never authorize a template.
UNCERTAIN requires operator review and never automatically repeats POST.

`refreshRequired` exposes that the acknowledged asset could not be observed under
the original authority/context. A current authorized operator can refresh the
account separately. Provider reclassification or incompatible observed content
is exposed as `WHATSAPP_TEMPLATE_CONFIGURATION_REVIEW_REQUIRED`; workflow readiness
continues to require configured, actual approved UTILITY content.

## Durable behavior

- Private `whatsappTemplateSetupJobs` capture the original actor/session,
  connection revision and validated configured option. Clients cannot supply body,
  examples, purpose, mappings, provider identity or approval.
- Complete a fresh paged catalogue dependency before creating. Preserve existing
  local identities, including disabled/missing historical bindings. Never recreate
  one merely because it is absent from Meta. Reject name and active-purpose
  conflicts using the retained business rules.
- Clinic/account option and purpose claims serialize pending work. Global
  `whatsappTemplateMutationClaims` reserve app/WABA/name/language before POST,
  including across sibling clinics sharing a WABA. These are conditional database
  reservations, not in-memory mutexes.
- Recheck current authority, entitlement, connection/claims, configured content
  and reservation ownership before each mutation attempt. Every source version
  and query gate is fenced by the conditional commit adapter.
- Only an explicit KNOWN_REJECTED 4xx may retry, at most five attempts. Honor
  bounded Retry-After up to 600 seconds and exponential delay starting at ten
  seconds. Each retry obtains a fresh catalogue check. A 5xx is ambiguous even
  when a generic adapter labels its response rejected.
- Network failure, malformed/mismatched success and expired 120-second dispatch
  leases quarantine the operation. Preserve the lease/reservation. A late original
  acknowledgement or explicit rejection can settle that same unresolved lease;
  neither path resends the request to discover its outcome.
- Acknowledgements are captured before projection even when authority changes or
  the clinic is removed during the request. Current-account approval still comes
  only from real catalogue facts. Never copy reconstructed POST content into an
  approved binding. Known creation may link an unassigned binding only after its
  actual provider content matches the configured option, including retained
  CRLF/LF equivalence; changed content/category or other assignments require
  review. Preserve local active flags. Bound repeated catalogue dependencies to
  twelve per operation.
- If original authority is revoked after acknowledgement, a new authorized setup
  can finish an unassigned compatible asset using its matching confirmed creation
  intent and a fresh actual catalogue. It never resubmits the creation request or
  borrows the revoked session. Other assignments and active-purpose conflicts
  remain protected; the source intent is audited.
- Written job and settled-catalogue triggers advance work. A minute sweep recovers
  abandoned dispatches and due known-rejection retries. The two new indexes cover
  due work and dependent-sync wakeups.

## Operator reconciliation

Inspect the review DTO, establish that every relevant provider request has settled,
and collect a durable provider evidence reference. Reconcile with outcome APPLIED
or NOT_APPLIED, `requestsSettled: true`, the current connection revision (nullable
if absent), expected dispatch lease UUID and password. Resolution requires the
lease to expire, current Platform Owner access and password verification. Reread
the password hash/credential version and job/reservation in the commit; a provider
response arriving during password verification wins instead of being overwritten.

NOT_APPLIED releases the owned reservation and records a terminal receipt without
sending. APPLIED retains the confirmed identity reservation and requests actual
catalogue evidence under valid original authority; it cannot set approval. Exact
replay by the same operator is idempotent; conflicting outcome/reference/lease/
connection revision is rejected. Attempts are rate limited and sensitive changes
audited without passwords, tokens, message content or provider response text.

Review is allowed for an inactive/unentitled clinic while it still exists, because
settling an external fact is administrative work. A removed clinic's late provider
fact stays in the private journal with a platform audit, without resurrecting its
clinic document. Full coordinated clinic/account deletion and retention remain
part of the outstanding deletion package; do not manually delete uncertain claims.

## Verification and outstanding acceptance

Initial focused catalogue/setup integration passes 51/51 (137.27s). Final expanded
webhook/setup coverage passes 47/47 (134.17s), including the unchanged webhook
stress case. Final setup coverage passes 30/30 (69.98s), including normalization,
real changed-content rejection and a newly authorized operator's recovery without
a repeated POST. The final full native regression passes 360/360 (746.20s), with
workspace build/lint/typecheck, native units 44/44, shared contracts 104/104 and
retained API 155/155 passing. The actual Functions exported setup/review routes and
disabled-provider setup/catalogue triggers pass along with previous journeys.
The Functions emulator uses installed Node26; Node24 cloud and Scheduler
deployment are separate pending acceptance. All providers in
emulator tests are captured transports; no live Meta asset was created.

Pending: workflow/system/interactive sends,
native frontend polling and Inbox integration, actual Meta approval/permissions,
Node24/cloud Scheduler/IAM/index validation and production deployment. Local
Functions smoke only checks real exported routes and disabled-transport triggers;
positive provider mutation/refresh paths are exercised with captured transports.
The full fresh Firebase backend goal remains incomplete.
