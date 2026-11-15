# PostgreSQL booking implementation — acceptance tests

Status: **test specification and contract unit tests added; integration/E2E not yet implemented or run**.

## Database invariants

- Two concurrent owner setup requests create exactly one calendar row for a business.
- A business calendar cannot be attached to another business.
- Two simultaneous requests for the same interval cannot both become confirmed.
- Owner approval rechecks collisions against already confirmed appointments.
- Repeated requests with the same idempotency key return the original result.
- Request-only mode never reports a confirmed booking.
- Owner-approval mode stores pending until explicitly approved.
- Rejected and cancelled appointments no longer block availability.
- Buffers on adjacent bookings are honored.
- Cross-tenant meeting-type IDs cannot be used to book.

## Scheduling

- Timezone transitions (DST spring gap and fall overlap).
- Sunday/weekend closures, overlapping windows, breaks and closed dates.
- Minimum notice, maximum booking horizon, invalid duration, past times.
- Reschedule and approval under concurrent load.

## API authorization

- Owner A cannot read/write Owner B policy or bookings.
- Non-owner membership cannot edit calendar settings.
- Invalid or missing credentials fail closed.
- Body/header business selectors do not override authenticated tenant.
- All writes produce tenant-scoped audit records.

## UI

- Mobile/desktop policy form, accessible labels and error states.
- Empty, loading, success and server-error states.
- Pending versus confirmed visual distinctions.
- One calendar, no staff/doctor selection.

Do not claim Phase 3 complete until these are automated and pass against PostgreSQL.
