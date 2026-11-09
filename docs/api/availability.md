# Availability API

Availability is calculated deterministically from persisted clinic, doctor,
service, schedule, exception, and appointment data. It never uses an AI model or
cached sample slots. All routes require a bearer token, an authorized
`X-Clinic-Id`, and `SCHEDULE_READ` permission.

## Endpoints

- `GET /api/v1/availability?doctorId=&serviceId=&date=` returns slots for one
  doctor on one clinic-local `YYYY-MM-DD` date. `serviceId` is optional.
- `GET /api/v1/availability/earliest?serviceId=&dateFrom=` searches assigned,
  active doctors and returns at most 20 chronologically earliest slots.

Each slot includes the doctor, clinic timezone, local date and wall-clock times,
UTC `startAt`/`endAt` instants, and resolved duration.

## Deterministic rules

The engine applies weekly hours, then a closed/custom-hours date exception,
then breaks. Duration precedence is doctor-service override, service duration,
then doctor default. Doctor-specific lead time and horizon override clinic
defaults. Only `HELD` and `CONFIRMED` appointments block a slot; cancelled,
completed, and no-show records do not.

All tenant and doctor/service assignment IDs are revalidated server-side.
Inactive doctors, inactive services, or unassigned doctor/service pairs produce
no slots. Missing or cross-clinic resources use `RESOURCE_NOT_FOUND`.

Timezone conversion uses IANA timezone rules. Nonexistent daylight-saving wall
times are omitted, UTC instants preserve the configured appointment duration,
and slots never cross the configured local range boundary. Booking endpoints
must still perform a fresh transactional overlap check; displayed availability
is not a reservation.
