# Doctor self-service API

All routes require an access token, an active clinic selected through
`X-Clinic-Id`, an active `DOCTOR` membership for that same user and clinic, and
an active Doctor profile whose `userId` matches the authenticated user.

The backend resolves `doctorId`; these routes never accept it from the client:

- `GET /api/v1/doctor/me` returns the linked Doctor profile.
- `GET /api/v1/doctor/me/appointments` returns only that Doctor's appointments
  and supports cursor, limit, search, status, and clinic-local date filters.
- `GET /api/v1/doctor/me/schedule` returns the Doctor's effective schedule.
- `PUT /api/v1/doctor/me/schedule` replaces the Doctor's own weekly schedule
  and breaks atomically.
- `POST /api/v1/doctor/me/exceptions` creates an own-schedule exception.
- `DELETE /api/v1/doctor/me/exceptions/:exceptionId` removes an own-schedule
  exception.
- `GET /api/v1/doctor/me/queue?localDate=YYYY-MM-DD` returns only queue
  sessions for the linked Doctor.

Supplying `doctorId` to an own-scope query is rejected as a non-whitelisted
field. A different clinic header is rejected by tenant context before Doctor
resolution. Missing, mismatched, disabled, or inactive links return
`403 DOCTOR_PROFILE_ACCESS_DENIED` without exposing another profile.

Broader clinic access remains fail-closed until SAAS-006 activates the
persisted permission evaluator. These routes implement only the Doctor's
identity-derived default scope.
