# Platform clinic lifecycle

Only an authenticated Platform Owner can change a clinic's operational status.
Clinic users cannot select a clinic in the request body or mutate another
clinic's lifecycle.

## Change clinic status

`PATCH /api/v1/platform/clinics/:clinicId/status`

Request body:

```json
{
  "status": "SUSPENDED"
}
```

Allowed values are `ACTIVE`, `SUSPENDED`, and `INACTIVE`. The response uses the
shared `PlatformClinic` contract.

The service locks the clinic row, records each real transition in the tenant
audit log as `PLATFORM_CLINIC_STATUS_UPDATED`, and treats a request for the
current status as an idempotent no-op. A lifecycle change does not alter the
clinic subscription, payment history, memberships, appointments, token queues,
or WhatsApp connection.

Existing tenant guards and webhook processing accept only `ACTIVE` clinics.
Consequently, suspended and inactive clinics disappear from normal membership
selection, clinic-scoped API access is denied, patient portal access is denied,
and inbound WhatsApp business processing is suppressed. Reactivation restores
those paths without rewriting operational data.

The Platform workspace lists every clinic and its status. Suspension,
inactivation, and reactivation require confirmation, and the operational
workspace cannot be opened while the clinic is not active.
