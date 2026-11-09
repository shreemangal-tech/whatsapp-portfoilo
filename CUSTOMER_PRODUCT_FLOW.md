# Clinic WhatsApp Receptionist — Complete Customer Flow

Document date: 12 September 2026

Verified against repository `main` at `b5cbf608f38a4aa70163ec06fe0f413340a4e77c`, including the local reliability hardening changes recorded in `docs/IMPLEMENTATION_STATUS.md`.

## 1. What this product is

Clinic WhatsApp Receptionist is a multi-clinic appointment and communication system. It connects a clinic's WhatsApp number with a staff web workspace.

It provides:

- WhatsApp appointment booking;
- fixed-time and token-queue booking modes;
- appointment confirmation, cancellation, and rescheduling;
- secure patient appointment links;
- doctor schedules, services, fees, and clinic information;
- a shared WhatsApp Inbox with bot-to-human handoff;
- a reception appointments workspace;
- reminders and message delivery tracking;
- clinic-scoped roles and permissions; and
- operational recovery for temporary queue failures.

The booking system is deterministic. It uses the clinic's saved doctors, services, schedules, policies, and current database availability. It does not use AI to guess availability, appointment status, fees, or booking decisions.

## 2. What this product is not

This is not an electronic medical record system. It does not provide diagnosis, prescriptions, symptoms, clinical notes, lab management, pharmacy, insurance, video consultation, or medical reports.

## 3. People and access

| Person         | Implemented access                                                                                                                                                                                                                |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clinic Owner   | Dashboard, Appointments, Inbox, Patients, Doctors, Services, Settings, team management, and clinic WhatsApp operations.                                                                                                           |
| Clinic Admin   | Dashboard, Appointments, Inbox, Patients, Doctors, Services, and permitted clinic settings. Cannot manage the team or technical WhatsApp connection.                                                                              |
| Receptionist   | Appointments, Inbox, Patients, and read access to Doctors, Services, schedules, and clinic information. Can run appointment and token-queue operations. Cannot open Dashboard or Settings and cannot change clinic configuration. |
| Platform Owner | Creates and selects clinics, completes provider onboarding, connects Meta WhatsApp assets, and assigns approved provider-managed message options.                                                                                 |
| Patient        | Uses WhatsApp and the secure appointment portal. No staff login is required.                                                                                                                                                      |
| Doctor         | A configured clinic resource used for booking and schedules. The current product does not provide a separate doctor login or doctor-specific staff account type.                                                                  |

A staff user may belong to more than one clinic. The clinic selector shows only active memberships. Every action is checked again by the server for the selected clinic and the user's role.

## 4. Complete clinic setup flow

The correct setup order is:

```text
Platform Owner creates clinic
  → Clinic Owner account is prepared
  → Clinic profile and timezone are saved
  → Clinic opening hours are saved
  → Services are created
  → Doctors are created
  → Services are assigned to doctors
  → Each doctor's booking mode is selected
  → Each doctor's schedule, breaks, leave, and exceptions are saved
  → Booking horizon, lead time, and reminder choices are saved
  → Owner adds Admin and Receptionist accounts
  → Platform Owner connects the clinic's Meta WhatsApp assets
  → Required provider message options are approved and assigned
  → Live inbound, outbound, booking, and token tests are completed
```

Setup progress is calculated from saved data. The system does not insert sample doctors, services, schedules, fees, clinic details, or WhatsApp identifiers.

## 5. Doctor booking modes

Every doctor uses one of two modes.

### 5.1 Time-slot doctor

A time-slot doctor accepts appointments at exact available times.

Availability is calculated from:

- the clinic timezone;
- the doctor's weekly schedule;
- breaks;
- closed dates, leave, and custom-hour exceptions;
- the selected service and its duration;
- doctor/service assignments;
- clinic or doctor booking horizon;
- clinic or doctor minimum lead time;
- active appointments already using capacity; and
- the doctor's active status and current booking mode.

The patient sees an exact clinic-local date and time. Before saving, the server locks and rechecks the slot. A stale slot cannot create a double booking.

### 5.2 Token-queue doctor

A token-queue doctor accepts bookings into a public queue session, such as a morning or afternoon session.

The patient sees:

- the doctor;
- the session date and public time range;
- the assigned token number; and
- in the portal, the current token and number of active patients ahead.

The system internally reserves real capacity to prevent overbooking, but that hidden capacity timestamp is never presented as the patient's promised appointment time.

Token numbers increase monotonically. Cancelled or completed token numbers are not reused.

Reception controls the queue through:

```text
Call First
  → lowest WAITING token becomes CURRENT

Complete & Next
  → expected CURRENT token becomes COMPLETED
  → lowest remaining WAITING token becomes CURRENT

No-show & Next
  → expected CURRENT token becomes NO_SHOW
  → lowest remaining WAITING token becomes CURRENT
```

Only one token can be CURRENT in a session. A stale action from a second receptionist is rejected instead of advancing the queue twice. A session can close only when it has no WAITING or CURRENT entries.

### 5.3 Changing a doctor's mode

Owners and Admins can change a doctor between `TIME_SLOT` and `TOKEN_QUEUE`. The server rejects the change while that doctor has future active appointments or active queue entries. Existing bookings never silently change meaning.

## 6. How doctor combinations behave in WhatsApp

### One eligible token-queue doctor

After service selection, the system automatically selects that doctor and asks the patient to choose a date and queue session.

### Multiple eligible token-queue doctors

The patient must select a specific doctor. “Any available doctor” cannot be used for a token-queue booking.

### Multiple eligible time-slot doctors

The patient may select a specific doctor or “Any available doctor.” For “Any available,” the system merges valid slots and identifies the doctor belonging to the selected slot.

### Mixed time-slot and token-queue doctors

The patient must select a specific doctor before continuing. The selected doctor's saved booking mode determines whether the next choice is an exact time slot or a queue session.

### Inactive or changed doctor

Inactive doctors cannot receive new bookings. If a doctor, service assignment, schedule, mode, slot, or queue session changes after an interactive WhatsApp message was sent, the old reply is revalidated against current clinic data and rejected safely when it is no longer valid.

## 7. Patient WhatsApp main menu

The main menu uses the clinic's current saved name and offers:

1. Book an appointment
2. Manage existing appointments
3. Doctor timings
4. Consultation fees
5. Clinic services
6. Clinic address
7. Talk to reception

Menu, back, cancel, and restart commands are handled by the deterministic conversation state machine.

## 8. WhatsApp booking flow

### Common beginning

```text
Patient chooses Book Appointment
  → chooses an active service
  → chooses an eligible doctor when required
  → chooses a clinic-local date inside the booking window
```

Every service, doctor, assignment, date, and interactive reply is reloaded using the clinic and conversation before it is accepted.

### Time-slot completion

```text
Choose available exact time
  → review doctor, service, date, time, duration, and applicable fee
  → confirm
  → server rechecks terms and capacity inside the booking transaction
  → confirmed appointment and booking reference are created
  → secure appointment link and confirmation are queued
```

If another patient takes the displayed slot first, no appointment is created for the losing request. The patient receives current replacement times or is returned to date selection.

### Token-queue completion

```text
Choose available queue session
  → review doctor, service, date, and public session range
  → confirm
  → server rechecks doctor mode, effective schedule, open session, and capacity
  → confirmed appointment and next token number are created atomically
  → confirmation shows the public session range and token number
  → secure appointment link is queued
```

If the queue session closes or fills before confirmation, no appointment is created. The patient receives current sessions or is returned to date selection.

## 9. Managing an appointment through WhatsApp

“My Appointments” finds upcoming `HELD` or `CONFIRMED` appointments belonging to the patient identified by the current clinic WhatsApp conversation.

After selecting an appointment, the patient can:

- request a new secure Appointment Link;
- reschedule a `TIME_SLOT` appointment in WhatsApp; or
- request cancellation with an explicit confirmation.

WhatsApp does not show the direct Reschedule button for a token-queue appointment. Verified token-session rescheduling is available through the secure patient portal.

### Time-slot rescheduling in WhatsApp

The patient chooses a new date and live slot for the existing doctor and service, then confirms. The server locks the appointment and rechecks capacity. If the new slot became unavailable, the original appointment remains unchanged.

### Cancellation in WhatsApp

Cancellation requires a Confirm Cancel action. The server rechecks ownership and current status, cancels applicable reminders, records the appointment event, and updates an active token entry when the appointment belongs to a queue.

## 10. Information flows in WhatsApp

- Doctor Timings lists active doctors, then displays the selected doctor's active weekly schedule in clinic-local time.
- Consultation Fees uses active services and active doctor/service assignments. It shows service defaults and doctor-specific fees only when configured.
- Clinic Services shows active service name, duration, and optional description.
- Clinic Address uses the clinic's saved address. If no address is configured, the system tells the patient to contact reception instead of inventing a location.

## 11. Talk to reception and bot handoff

The reception menu action and the recognized reception, human, or agent requests switch the conversation from BOT to HUMAN.

```text
Patient requests reception
  → one acknowledgement is sent
  → conversation enters HUMAN mode
  → later patient messages are saved and marked unread
  → automated workflow replies stop
  → staff handles the conversation in Inbox
  → staff selects Return to Bot when finished
  → a fresh main-menu conversation starts
```

Staff manual replies are stored in the same conversation history and identify the authenticated sender.

During Meta's open 24-hour reply window, staff can send normal text. Outside that window, Inbox offers only eligible approved static provider messages. Appointment reminder templates with appointment placeholders cannot be manually sent from Inbox.

## 12. Secure patient appointment portal

The appointment link opens `/a`. The secret is carried in the URL fragment, removed from browser history immediately, exchanged once, and then held in a secure browser cookie. It is not saved in browser storage.

The portal shows only:

- masked patient identity;
- booking reference;
- clinic contact and directions;
- doctor and service;
- applicable fee;
- appointment status; and
- the correct time-slot or token-queue presentation.

For token appointments, the portal refreshes the current token and patients-ahead count every 30 seconds while visible, with an additional manual refresh control.

Cancellation and rescheduling require a WhatsApp one-time code. The code expires after five minutes, has bounded attempts, and verification is valid for ten minutes. The selected action is short-lived and one-use.

Portal changes are revalidated at commit time:

- time-slot rescheduling checks the new exact slot again;
- token rescheduling locks source and target sessions, allocates fresh capacity and a new token atomically;
- cancellation updates the appointment, queue entry, and reminders together; and
- repeating the same completed request safely returns the recorded result instead of applying it twice.

## 13. Staff web modules

### Login and clinic selection

Staff signs in with email and password. The secure session can be revoked at logout. Users with multiple active memberships can switch clinics. Clinic switching clears clinic-specific screen state before loading the next clinic.

### Dashboard

Available to Owners and Admins. It shows selected-day appointment totals, upcoming active appointments, recent conversations, handoff work, delivery failures, and setup guidance. Receptionists do not see Dashboard.

### Appointments

Available to Owners, Admins, and Receptionists.

It provides:

- Day, Week, and Upcoming views;
- doctor, status, date, booking-reference, patient-name, and phone search/filtering;
- active and historical inactive doctor visibility;
- receptionist-created patients and appointments;
- server-provided availability;
- appointment details and event history;
- cancellation, confirmation, completion, no-show, and rescheduling where valid;
- token number and public session presentation;
- live token-queue controls after selecting a token doctor; and
- appointment-link delivery state and Send New Appointment Link.

For `TOKEN_QUEUE` appointments, booking mode is authoritative. Generic Complete, No-show, and reschedule actions are not shown. Waiting-token cancellation follows token-aware rules; Current completion and no-show use the live queue. If token data is unexpectedly missing, the screen displays “Token queue data unavailable” and disables standard actions.

### Inbox

Available to Owners, Admins, and Receptionists.

Staff can:

- search and filter conversations;
- filter BOT, HUMAN, and Needs Staff conversations;
- read chronological inbound and outbound messages;
- see queued, sent, delivered, read, and failed message states;
- view the nearest upcoming appointment context;
- assign an active teammate;
- mark a conversation read;
- pause the bot and take over;
- send an allowed manual text or approved provider message; and
- return the conversation to the bot.

Live updates are filtered by the currently selected clinic.

### Patients

Available to Owners, Admins, and Receptionists.

Staff can add a patient and search by name, WhatsApp number, or email. Patient detail shows contact identity, status, appointment counts, upcoming and previous appointments, doctors seen, services used, and communication context. It does not contain clinical records or medical notes.

### Doctors

Owners and Admins can create, edit, deactivate, and reactivate doctor configuration. Receptionists can read it.

Doctor configuration includes:

- name, specialization, and optional biography;
- active status;
- `TIME_SLOT` or `TOKEN_QUEUE` booking mode;
- assigned services;
- consultation fee and service-specific effective fee/duration;
- default slot duration;
- booking lead time and horizon overrides;
- weekly schedule;
- breaks; and
- closed-date or custom-hour exceptions.

Deactivation preserves historical appointments.

### Services

Owners and Admins can create, edit, deactivate, and reactivate services. Receptionists can read them.

A service has a clinic-unique name, duration, currency, optional fee, description, active status, and doctor assignments. A doctor assignment may override that service's default fee or duration.

### Settings

Available to Owners and Admins. Receptionists do not see Settings.

Settings contains:

- Setup Progress;
- Clinic Details;
- Clinic Hours;
- Booking Rules and reminder choices;
- WhatsApp connection health; and
- Staff Access for Owners.

Only the Owner can add, update, or deactivate Admin and Receptionist memberships. Technical Meta connection and provider-message setup belong to the Platform Owner workflow.

### Platform Clinics

Available only to the Platform Owner. This area creates clinics, opens a clinic context, starts and completes Meta Embedded Signup, refreshes provider message choices, and assigns approved ready-made message options. Normal clinic users cannot access these routes.

## 14. Appointment status and action rules

| Appointment or queue state              | Correct staff action                                                                                               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Time-slot `HELD`                        | Confirm or cancel when allowed.                                                                                    |
| Time-slot `CONFIRMED`                   | Reschedule, cancel, complete, or mark no-show when allowed.                                                        |
| Time-slot terminal state                | No invalid lifecycle action is offered.                                                                            |
| Token `WAITING`                         | Cancel through token-aware appointment cancellation, or use queue flow when it becomes current.                    |
| Token `CURRENT`                         | Complete & Next or No-show & Next from the live queue. Generic actions and detail-view cancellation are not shown. |
| Token terminal state                    | No further queue transition.                                                                                       |
| Token booking with missing queue detail | Standard actions are disabled and a defensive error is shown.                                                      |
| Queue session with active entries       | Close is rejected.                                                                                                 |

## 15. Confirmations, reminders, and delivery states

Booking creates the appointment, audit/event history, secure link grant, confirmation intent, and applicable reminder records transactionally.

Confirmations use free-form WhatsApp text only when a real patient inbound message has opened Meta's reply window. Outside that window, the system requires the clinic's active approved appointment-confirmation provider message.

Reminder choices are:

- 24-hour reminder, enabled by default; and
- 2-hour reminder, disabled by default.

Only reminders that still occur in the future are created. Rescheduling replaces obsolete reminders. Cancellation, completion, and no-show cancel remaining scheduled reminders. Immediately before sending, the worker reloads the appointment and sends only if it is still confirmed and in the future.

Outbound message history records queued, sent, delivered, read, and failed states. Provider status updates are monotonic: a late `SENT` or `DELIVERED` update cannot move a message backward from `READ`.

## 16. Temporary outage and restart behavior

PostgreSQL is the durable source of pending outbound messages. BullMQ/Redis executes delivery work.

```text
Appointment or reply is committed
  → outbound message remains QUEUED + NOT_STARTED
  → first BullMQ enqueue fails because Redis is unavailable
  → business action remains committed and message remains pending
  → Redis recovers or worker restarts
  → dispatcher scans PostgreSQL at startup and every 30 seconds
  → same message ID is enqueued
  → worker claims and sends it once
```

A temporary queue failure does not permanently mark the patient reply failed. Provider rejection, exhausted provider retries, and an uncertain provider result remain separate visible operational states. An uncertain send is not automatically resent because doing so could duplicate a real WhatsApp message.

Monitoring exposes failed, uncertain, two-minute pending-warning, and ten-minute pending-critical outbound counts. Infrastructure monitoring must separately watch Redis, BullMQ depth/failed jobs, and worker health.

## 17. Security and clinic isolation

- Every clinic-owned staff action requires an authenticated user and active clinic membership.
- The server derives permissions from the membership; a clinic ID in a request is not accepted as authorization.
- Webhooks resolve the clinic from the stored WhatsApp connection.
- Webhook signatures use the raw request body and invalid signatures are rejected before persistence.
- Repeated provider events are deduplicated.
- Interactive reply IDs are signed, conversation-bound, clinic-bound, and revalidated against current data.
- WhatsApp access tokens are encrypted at rest and are not returned through normal APIs.
- Sensitive operational changes and staff messages have audit history.
- Dates are stored in UTC and displayed using the clinic timezone.

## 18. Customer acceptance checklist

Do not call a clinic live until each applicable item is confirmed with real clinic data:

- [ ] Owner, Admin, and Receptionist access matches the role table.
- [ ] Clinic name, timezone, contact information, address, and opening hours are correct.
- [ ] Every active service, fee, duration, and doctor assignment is correct.
- [ ] Every doctor's active status, booking mode, schedule, breaks, leave, and exceptions are correct.
- [ ] A time-slot booking shows an exact time and cannot reuse occupied capacity.
- [ ] A token booking shows a session range and token, not the hidden capacity time.
- [ ] One-doctor, multiple-doctor, and mixed-mode selection behave as described.
- [ ] Reception can call, complete, no-show, cancel, and close a queue only in valid states.
- [ ] WhatsApp menu, information, booking, My Appointments, and Talk to Reception work on a real phone.
- [ ] Inbox receives the conversation, supports takeover, manual reply, assignment, and Return to Bot.
- [ ] Secure appointment link opens on supported mobile browsers.
- [ ] Portal OTP cancellation and both time-slot/token rescheduling are verified.
- [ ] Confirmation and enabled reminders use approved Meta message paths.
- [ ] Sent, delivered, read, failed, pending, and uncertain operations are visible as applicable.
- [ ] A controlled temporary Redis interruption recovers a pending outbound message once.
- [ ] A second test clinic cannot access the first clinic's patients, appointments, conversations, queues, or settings.
- [ ] Production release evidence records the deployed Git SHA, image tags, migration result, API/worker/database/Redis/Nginx health, and real inbound/outbound/booking test results.

Automated CI proves repository quality gates. It does not prove that a specific version is deployed or that real Meta credentials and phones work. Production acceptance must be recorded separately.

## 19. Current documented limitations

- No Arrived or Checked-in appointment state.
- No separate doctor login or doctor-to-user identity model.
- No clinical or EMR functionality.
- No claim of production deployment without an independently completed deployment record and real WhatsApp acceptance test.

This guide describes implemented product behavior only. Future ideas and unimplemented roadmap items are intentionally excluded.
