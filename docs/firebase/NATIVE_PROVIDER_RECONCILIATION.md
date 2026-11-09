# Native provider outcome reconciliation

Keep PostgreSQL. This package adds an explicit operational recovery path to the
separate Firebase backend. See [ADR044](../decisions/044-firebase-provider-reconciliation.md)
and [durable operations](NATIVE_WHATSAPP_OPERATIONS.md). Native integration 233/233,
native unit 23/23, contracts 104/104 and retained API 155/155 pass, along with
workspace lint, strict typecheck and build. Actual Functions review, password
rejection, resolution/replay and stored audit checks pass with live Meta disabled.

## Operator procedure

1. Investigate the original operation with Meta/provider support. Establish both
   the actual effect and that every original dispatch has settled and can no
   longer produce a later effect. Retain evidence in the operational incident
   system. A timeout, expired lease or current state query alone is insufficient.
   If either fact is unknown, leave the operation UNCERTAIN and its locks held.
2. Sign in as a current Platform Owner with access to the active clinic and its
   WhatsApp plan entitlement. GET
   `/api/v1/platform/clinics/{clinicId}/whatsapp/operations/{id}`. Review the
   operation kind, status, connection revision, dispatch lease and expiry.
3. POST the same path with `/reconcile`, using `outcome: APPLIED` or
   `NOT_APPLIED`, an opaque `evidenceReference` such as an incident ID,
   `requestsSettled: true`, `expectedConnectionRevision`, `expectedLeaseId` and
   the operator's current `password`. Do not include credentials, patient details
   or free-form clinical text. The endpoint checks current authority again after
   password verification and fences every observed record at commit.
4. Review the receipt and connection state. APPLIED projects the verified fact;
   NOT_APPLIED records terminal failure. Neither path sends a provider mutation.
   Both retain an immutable audit/receipt and require fresh connection review
   before subsequent setup. Readiness stays suppressed. A settled disconnect
   erases credentials and remains disabled. Failed signup cleanup releases its
   safe binding without automatically continuing registration/subscription.
5. Retry an identical resolution after a lost HTTP response. It returns the
   existing receipt; changed outcome, evidence, original fence or operator
   conflicts. A crash after the APPLIED receipt is saved leaves CONFIRMED work
   recoverable by the existing worker without another provider request.

## Boundaries

Requests with active/unexpired dispatches, stale ownership, missing original
dispatch metadata, changed credentials or conflicting receipts fail closed.
No timer unlocks an uncertain account. Password attempts use the durable per-user
rate limiter. Review omits tokens, encryption material and internal actor stamps.
Successful reconciliation invalidates the original lease so a late local response
cannot overwrite the receipt. Remote quiescence remains the operator's externally
verified prerequisite; local fencing cannot cancel a request already at Meta.

Emulator fixtures test the authority and recovery protocol with synthetic data.
They do not establish real Meta evidence, deploy cloud resources or change SQL.
Live provider acceptance, operator runbook rehearsal, cloud IAM/indexes/timers and
browser integration remain pending. Detailed local results are recorded in
[implementation status](../IMPLEMENTATION_STATUS.md).
