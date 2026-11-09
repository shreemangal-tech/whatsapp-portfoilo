# Permission audit and S4 doctor visibility

## Findings

The supplied screenshots report `Your clinic plan does not include doctor
availability`. A doctor limit of two does not enable that feature or create two
doctor profiles. The Billing screenshot reports `0 / 2`; it does not demonstrate
two active profiles. The live clinic data was not reachable for independent
verification, so missing/deactivated/unlinked staff records remain unconfirmed.

Code inspection found that new plans defaulted to appointments, patients and
services without doctor availability. The Appointments workspace then combined
its primary request with a forbidden doctor request, failing the whole page.

## Implemented corrections

- Central feature dependencies and server rejection of incomplete new feature
  sets, including transitive dependencies. Existing purchased grants unchanged.
- Reviewed plan version creation with dependency warnings and repaired defaults.
- Appointment history remains readable when doctor access is excluded; booking
  requires all supporting reads and appointment-write permission.
- Read-only appointments, patient creation, conversations and token queues no
  longer expose write controls. Read-only Inbox does not automatically mark read.
- Doctors, Services and Settings avoid forbidden secondary catalog/schedule
  requests. Unavailable service catalogs do not offer clearing assignments.
- Schedule edits require schedule permissions independently of doctor profile
  editing. Doctor PATCH cannot bypass that boundary through `scheduleMode`.
- API tests cover tenant isolation, custom write denial, permission revocation,
  disabled membership, plan immutability and doctor-own scope. No owner/tenant
  bypass, implicit grants, or production schema migration was introduced.

## Live S4 repair after deployment

1. In Platform Owner > Plans, select S4 and **Create new version**.
2. Review the included features, including Doctor availability and the other
   appointment dependencies. Keep the intended staff limits and commercial
   terms; save using a unique plan code.
3. In Billing, explicitly assign the replacement to the intended clinic and
   review its subscription status/dates. Saving a plan alone does not do this.
4. Check that the two actual doctor profiles exist, are active and belong to
   this clinic; link doctor logins through staff management where required.
   The clinic owner account is not automatically a doctor profile.
5. Refresh the owner session, verify Doctors and the booking selector, then test
   one owner, doctor and receptionist workflow against the deployed environment.

No live subscription or clinic staff records were modified during this audit.

## Verification scope

The dedicated PostgreSQL permission suite uses a disposable database whose name
ends in `_test`, with all repository migrations deployed. It substitutes only
the live-event transport with the existing in-memory adapter. Production and
the normal Redis-backed integration configuration are unchanged. Redis/Docker
was unavailable on this host; the full Redis-backed suite was not verified.

Run the focused suite with a disposable `DATABASE_URL`,
`QUEUE_WORKERS_ENABLED=false`, and:

```powershell
pnpm --filter @clinic/api exec vitest run --config vitest.permission-audit.config.ts
pnpm --filter @clinic/admin exec playwright test permission-boundaries.spec.ts browser-safety-net.spec.ts --project=chromium
```

See the dated verification entry in `IMPLEMENTATION_STATUS.md` for final results.
