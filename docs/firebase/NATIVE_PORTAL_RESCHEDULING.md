# Native portal reschedule options and prepared moves

ADR063 adds GET `/api/v1/patient-portal/reschedule-options?localDate=YYYY-MM-DD`,
POST `/api/v1/patient-portal/actions/reschedule/prepare` and POST
`/api/v1/patient-portal/actions/reschedule/commit`. Contracts match the retained
portal shapes. PostgreSQL is preserved.

Options require a current portal cookie; doctor, patient, service and booking mode
come from its current appointment. Unknown query fields are rejected. Return only
clinic-local slot times or eligible queue session IDs/times, without other patient
data. Use current native schedules, exceptions, blockers, capacity and deterministic
queue materialization. Exclude the existing slot/session. Options do not reserve
capacity and are not authority to mutate.

Prepare and commit share ADR062's exact Origin/JSON/CSRF, current session/grant/
patient/plan and actual verified-challenge step-up checks. Prepare accepts only a
same-mode target and validates it through the existing appointment or patient queue
move plan without applying it. Persist a session/grant-bound five-minute intent
with source snapshot and target timing/quoted terms. The browser cannot switch
doctor/service or select a different patient or appointment.

Commit repeats all authority and source checks and prepares a fresh transactional
domain plan. Target timing/terms must still match confirmation. Fresh overlap or
queue allocation checks prevent taking a newly occupied slot. A changed target,
closed queue, called patient or stale source rejects without releasing the original
appointment. Appointment, queue entry/counter, reminder changes, PATIENT events/
audit, intent consumption and replay result share one conditional commit.

Existing quoted fees, currency and booking reference are preserved. A queue move
retains the appointment/entry identity and allocates the current next token at
commit. Grant retention follows the new actual slot end or queue session end;
existing browser session absolute expiry does not extend.

Cancellation and rescheduling share the session idempotency namespace. A key cannot
be reused for a different action/intent. Same-key/same-intent retries revalidate
current security and return the persisted redacted result without another move.
Older cancellation intents without target fields still decode as null targets.

Only future CONFIRMED appointments are advertised for rescheduling; queue entries
must be WAITING. The shared response contract can report only CONFIRMED after a
move, while the domain kernel preserves HELD. This new portal restriction avoids
reporting a confirmed appointment incorrectly. HELD cancellation and existing
staff/domain behavior are preserved.

## Verification

Affected integration passes 59/59 across four suites (218.29s): fourteen new
rescheduling cases, seventeen cancellation, twelve portal read and sixteen patient
queue move cases. It covers scoped advisory options, fresh occupancy checks,
concurrent confirmations, duration/source changes, cross-action idempotency,
foreign scope, queue closure/calling, same-entry moves, grant retention, HELD
capabilities and protected HTTP options/prepare/commit.

Native build, lint, strict typecheck and units 63/63 pass. Actual exported Functions
runtime smoke passes, including scoped options and cancellation/rescheduling
rejection without verified step-up, plus prior portal/WhatsApp journeys. Successful
OTP and mutation HTTP behavior uses real Auth/Firestore/domain services with an
injected provider transport. No live Meta calls are made. OpenAPI contains 130
operations; this is not an overall completion percentage. Runtime uses host Node
26; deployed Node 24, scheduled recovery timers, browser and cloud acceptance are
not verified here.

ADR064 adds [notification links/delivery and pending-grant activation](NATIVE_APPOINTMENT_NOTIFICATIONS.md).
Scheduled reminder dispatch, full automatic workflow
registration, temporary-record cleanup, full Inbox/dashboard/deletion parity,
frontend connection, browser and cloud acceptance remain part of the full goal.
