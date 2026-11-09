# Doctor schedules API

All endpoints require a bearer access token and an `X-Clinic-Id` header. Doctor
and exception IDs are always revalidated against the authenticated user's
selected clinic.

The clinic timezone is authoritative. Weekly hours and breaks use local weekday
numbers (`0` Sunday through `6` Saturday) and `HH:mm` local wall-clock times.
Exceptions use a calendar date in `YYYY-MM-DD` form; these values are not UTC
instants and must be interpreted in the returned clinic `timezone`.

## Endpoints

- `GET /api/v1/doctors/:doctorId/schedule` returns weekly hours, breaks,
  exceptions, and the clinic timezone. Receptionists may read it.
- `PUT /api/v1/doctors/:doctorId/schedule` atomically replaces weekly hours and
  breaks. Administrators and owners may write it.
- `POST /api/v1/doctors/:doctorId/exceptions` creates one date exception.
- `DELETE /api/v1/doctors/:doctorId/exceptions/:exceptionId` removes a scoped
  exception and returns `204`.

Multiple non-overlapping weekly ranges are allowed per day. Breaks must be
non-overlapping and fully contained within an active weekly range. An empty
replacement clears the regular schedule.

Exception type `CLOSED` must not include custom times. `CUSTOM_HOURS` requires
both `customStartLocalTime` and `customEndLocalTime`, with start before end. A
doctor can have only one exception per local date.

Invalid structures use `INVALID_SCHEDULE`, duplicate local-date exceptions use
`SCHEDULE_EXCEPTION_CONFLICT`, and inaccessible or missing resources use
`RESOURCE_NOT_FOUND`. Mutations and their audit records commit in the same
database transaction.
