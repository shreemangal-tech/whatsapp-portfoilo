# Settings and Inbox Correctness Plan

## Purpose

This document controls the corrective audit of the clinic Settings, WhatsApp
connection, and shared Inbox. The goal is not cosmetic polishing. Every visible
state must match persisted server state, every action must explain its effect,
and every critical workflow must be verified from the browser through the API,
database, queue, and Meta adapter.

No item in this document is complete merely because the UI compiles.

## Problems observed

1. A HUMAN/Reception conversation can show **Resume bot** while the manual reply
   composer is not visible.
2. Interactive messages are rendered as the placeholder `interactive message`
   instead of the patient-visible selection or button/list label.
3. Settings previously displayed encrypted-secret inputs as empty and then
   incorrectly required the user to re-enter an unchanged webhook token.
4. Connection success, readiness, and last-message failure can appear
   contradictory without explaining which signal is current.
5. Owner, admin, and receptionist views need to be checked independently so UI
   visibility and server authorization cannot disagree.
6. Existing documentation and implementation-status claims must be corrected if
   live behavior does not satisfy them.

## Product rules

- A clinic owner connects and maintains WhatsApp.
- A receptionist works from Inbox and never handles Meta credentials.
- A conversation in BOT mode has a **Take over** action and no manual composer.
- A conversation in HUMAN mode has a permanently visible manual composer and a
  **Resume bot** action.
- Manual free-form replies are allowed only inside Meta's 24-hour customer
  service window. Outside it, the UI must explain that an approved template is
  required before the user submits.
- Clinic information hours describe when the clinic is generally open. Doctor
  schedules and exceptions determine bookable appointment slots.
- Saved secrets are never returned to the browser. Replacing an access token
  must preserve the stored webhook verify token and existing subscription.
- Test-only controls must be visibly marked and absent from production.
- Raw provider codes and placeholder content must not be presented as normal
  user-facing information.

## Intended Settings workflow

### Initial clinic setup

1. Clinic details: name, India-first timezone/currency, contact and address.
2. Clinic information hours: open/closed days and general public hours.
3. Doctors: doctor identity, services, bookable schedule and exceptions.
4. Booking rules: duration/horizon/lead time and reminders.
5. WhatsApp: connect the clinic-owned WABA and phone.
6. Staff access: invite owner/admin/receptionist with server-enforced RBAC.

The setup guide must link directly to each unfinished step and explain why it is
needed. Completion must be derived from real API data rather than browser state.

### Existing WhatsApp connection

The default view shows only:

- connected phone and account name;
- receive/send/template health in plain language;
- current action required, if any;
- **Replace expired access token**, **Reconnect**, or **Disconnect** when needed.

Replacing an access token accepts only the new access token. The API validates
it against the stored WABA and phone before saving, preserves the encrypted
webhook verify token, preserves subscription state, and writes an audit event.

Technical IDs, developer test sending, template synchronization, subscription,
and destructive actions remain collapsed and role-restricted.

## Intended Inbox workflow

1. Load tenant-scoped conversation list and assignees.
2. Select a conversation and fetch its details and chronological messages.
3. Mark it read without changing ownership or mode.
4. Display patient text, selected button/list labels, media descriptions,
   sender, clinic-local time, and delivery status.
5. BOT mode: show **Take over**. The bot may continue deterministic automation.
6. HUMAN mode: stop automation, show assignment and a fixed reply composer.
7. Before manual send, show whether free-form sending is currently permitted.
8. Persist and enqueue the reply, display QUEUED/SENT/DELIVERED/READ/FAILED, and
   show safe corrective guidance for failure.
9. **Resume bot** clears the handoff and starts a fresh root-menu state.
10. Live events refresh only the active clinic and never duplicate messages.

## Audit method

For each workflow, trace and record all five layers:

| Layer             | Evidence required                                                           |
| ----------------- | --------------------------------------------------------------------------- |
| UI                | Exact render condition, loading/empty/error/success state, accessible label |
| Contract          | Request and response schema with stable validation messages                 |
| API/domain        | RBAC, clinic scope, state rule and audit event                              |
| Persistence/queue | Correct row mutation, idempotency and durable job behavior                  |
| Provider          | Correct Meta payload, policy enforcement and sanitized failure mapping      |

## Work sequence

### Phase 1 — Reproduce and inventory

- Reproduce the missing composer using the current HUMAN conversation.
- Inspect computed layout and every conditional render that can hide it.
- Query the selected conversation, membership, assignment, messages and latest
  inbound time without exposing secrets.
- Inventory all placeholder or ambiguous strings in Settings and Inbox.

### Phase 2 — Correct message normalization and rendering

- Verify inbound interactive parsing for button replies and list replies.
- Store a useful normalized title/label while retaining raw payload only for
  support and replay.
- Render historic normalized messages safely; provide a meaningful fallback for
  old rows that lack normalized content.
- Add parser, persistence and UI tests for text, buttons, lists, media and
  unsupported messages.

### Phase 3 — Correct HUMAN-mode operation

- Make the reply composer structurally visible for every authorized HUMAN
  conversation, independent of optional appointment/error rows.
- Explain assignment separately from permission to reply.
- Show messaging-window eligibility before send.
- Verify take over, assign, reply, failure, retry guidance and resume bot.
- Verify two simultaneous staff sessions cannot cause mode or assignment leaks.

### Phase 4 — Complete Settings audit

- Verify each section against its API and persisted data.
- Remove duplicate, contradictory or implementation-oriented wording.
- Keep advanced Meta controls out of the normal clinic-owner path.
- Verify owner/admin/receptionist visibility and API enforcement separately.
- Verify mobile and desktop layouts at representative viewport sizes.

### Phase 5 — End-to-end verification

- Unit: formatting, state labels, parser and provider errors.
- Integration: tenant isolation, RBAC, credential preservation, handoff/manual
  send, normalized interactive persistence and messaging-window policy.
- Concurrency: simultaneous inbound processing and staff actions.
- E2E: owner setup and receptionist HUMAN reply journey.
- Build, lint, typecheck and formatting for every affected package.
- Manual Meta test: allowed recipient, fresh token, inbound selection, takeover,
  manual reply, delivered/read status and resume bot.

## Acceptance criteria

- The screenshot state **Reception + Resume bot + no reply composer** is
  impossible for a user with `CONVERSATION_WRITE`.
- No supported interactive message is shown only as `interactive message` or
  `WhatsApp selection` when Meta supplied a user-visible label.
- Updating an access token never asks for or changes the webhook verify token.
- A rejected token is not stored.
- Settings explains clinic hours versus doctor booking hours before editing.
- Receptionists cannot see or call WhatsApp credential-management operations.
- Owner/admin/receptionist browser journeys agree with server RBAC.
- All tenant-owned reads and writes remain clinic scoped.
- Documentation reflects verified behavior, not intended behavior.

## Reporting

For every defect found, record:

1. visible symptom;
2. root cause;
3. affected files/contracts;
4. fix and security implications;
5. automated verification;
6. remaining external Meta acceptance step, if any.

## Verified results — 2026-08-09

### Inbox and manual replies

- **Symptom:** a HUMAN conversation showed **Resume bot** but the reply box was
  below the visible panel.
- **Root cause:** the Inbox used nested fixed grid rows whose message region
  could grow beyond the panel instead of shrinking and scrolling.
- **Correction:** the Inbox now uses a bounded viewport layout with a flexible,
  scrollable message region and a fixed composer. A receptionist browser
  session verified that the composer remains visible.
- **Policy:** the composer now explains whether the normal 24-hour WhatsApp
  reply window is open. A closed window is rejected by the API with stable
  `MESSAGING_WINDOW_CLOSED` guidance instead of becoming a generic server
  error.

### Interactive WhatsApp messages

- **Symptom:** patient selections and bot menus appeared as `interactive
message` or `WhatsApp selection`.
- **Root cause:** useful titles and bodies were retained in structured payloads,
  but Inbox used only the nullable plain-text column.
- **Correction:** one shared formatter now derives safe display text for button
  replies, list replies, outbound menus, templates, media, and locations. It
  also repairs display of historic rows without altering their raw payload.
- **Verified examples:** `Selected: Book Appointment`, `Selected: Derma`, and
  `Choose a doctor, or let us find any available doctor.` are visible in the
  live Inbox.

### Roles and Settings

- **Symptom:** receptionists could open Settings even though its APIs correctly
  rejected credential and clinic-management calls.
- **Correction:** Settings is absent from receptionist navigation. Owner/admin
  visibility remains aligned with server permissions, while Meta credentials
  remain owner-only.
- **WhatsApp credentials:** replacing an expired access token uses the dedicated
  access-token endpoint. The saved encrypted webhook verify token is preserved
  and never returned to the browser.

### Currency consistency

- **Symptom:** one fee response mixed `IND` and `$` even though the clinic is in
  India.
- **Root cause:** an invalid historic `IND` value was accepted as any
  three-letter string, while older doctors retained USD.
- **Correction:** currencies must now be supported ISO 4217 codes. Migration 12
  repairs `IND` to `INR` and synchronizes current doctor/service fee currencies
  to the clinic source of truth. Appointment currency remains a historical
  snapshot except for the invalid `IND` correction.
- **Live verification:** Abhishek Clinic, both services, and both doctors now use
  `INR`; the Doctors page displays fees with the rupee symbol.

### Doctor availability

- **Observed live state:** two active doctors and two active services exist, but
  there are no doctor-to-service assignments. Anshul has Sunday working hours;
  Radhika has no saved working hours.
- **Meaning:** a doctor is bookable only when active, assigned to the selected
  service, and covered by a saved schedule without a break, leave exception, or
  conflicting appointment.
- **UI result:** each incomplete doctor card now says **Not bookable yet** and
  gives the exact next action instead of presenting an unexplained “Not
  available.” Clinic information hours remain separate from doctor bookable
  hours.

### Verification evidence

- 12 migrations applied successfully to a fresh disposable database.
- Unit: API 61, contracts 33, database 14, admin 14, config 2.
- Integration: API 96 across 22 files; database 2.
- E2E: API 3; admin 14 utility/security journeys.
- Lint, typecheck, formatting, and production builds pass for affected apps and
  packages.
- Remaining external step: Meta production-number ownership, billing,
  verification, approved templates, and a final real-provider send/receive test.
