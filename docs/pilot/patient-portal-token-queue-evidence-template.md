# Patient portal and token queue pilot evidence

Use this record with `patient-portal-token-queue.md`. Do not paste portal links, fragment credentials, OTPs, cookies, CSRF values, phone numbers, access tokens, or patient appointment details into this file.

## Release

- Release/commit:
- Production deployment identifier:
- Portal host:
- API host:
- Test date and clinic timezone:
- Operator:
- Secret-free evidence location:

## Automated release gate

| Check                                              | Result  | Evidence reference |
| -------------------------------------------------- | ------- | ------------------ |
| Fresh migrations                                   | Pending |                    |
| `pnpm test:pilot`                                  | Pending |                    |
| Format, lint, typecheck, build                     | Pending |                    |
| Production dependency audit                        | Pending |                    |
| API/worker, migration, and admin images            | Pending |                    |
| Nginx syntax and production Compose validation     | Pending |                    |
| Portal response security headers and robots policy | Pending |                    |

## Real link acceptance

Generate a separate appointment link for each row. Record versions and a secret-free screenshot or screen-recording reference. Confirm the address bar and history no longer contain `#p=` after the appointment loads.

| Client           | Device/OS | WhatsApp/browser version | `/a` loads | Fragment removed | Back/history safe | Result  | Evidence reference |
| ---------------- | --------- | ------------------------ | ---------- | ---------------- | ----------------- | ------- | ------------------ |
| Android WhatsApp |           |                          | Pending    | Pending          | Pending           | Pending |                    |
| Android Chrome   |           |                          | Pending    | Pending          | Pending           | Pending |                    |
| iPhone WhatsApp  |           |                          | Pending    | Pending          | Pending           | Pending |                    |
| iPhone Safari    |           |                          | Pending    | Pending          | Pending           | Pending |                    |
| WhatsApp Web     |           |                          | Pending    | Pending          | Pending           | Pending |                    |

- Forwarded link permits limited viewing but cancellation/rescheduling still requires WhatsApp verification: Pending
- **Send New Appointment Link** revokes the prior link and the replacement works: Pending
- Nginx/API log scan contains no fragment credential, portal token, OTP, CSRF value, cookie, phone number, or appointment data: Pending
- Reviewer and time:

Stop the rollout if any real client strips the fragment before navigation. Do not place the credential in a query parameter.

## One-doctor production pilot

- Clinic approval reference:
- Doctor reference (internal ID or secret-free label):
- Observation window:
- WABA subscription and phone registration verified: Pending
- Confirmation/authentication/reminder templates approved and linked: Pending
- Doctor had no future active bookings before mode change: Pending
- Queue schedule and assigned services reviewed by clinic owner: Pending

| Journey/action            | Expected evidence                                              | Result  | Evidence reference |
| ------------------------- | -------------------------------------------------------------- | ------- | ------------------ |
| Reception booking         | Source `ADMIN`, public session, token, one portal confirmation | Pending |                    |
| WhatsApp booking          | Public session, next sequential token, one portal confirmation | Pending |                    |
| Call first                | Correct queue state and audited staff action                   | Pending |                    |
| Complete & next           | Completed entry and exactly one next-token advance             | Pending |                    |
| No-show & next            | No-show entry and exactly one next-token advance               | Pending |                    |
| Patient cancellation      | Fresh OTP, atomic cancellation, reminders reconciled           | Pending |                    |
| Patient rescheduling      | Fresh OTP, new session/token, old entry removed atomically     | Pending |                    |
| Link rotation             | Old link revoked and new link delivered once                   | Pending |                    |
| Reminder delivery         | Public session range/token, no hidden capacity time            | Pending |                    |
| Provider failure/recovery | Visible failure, safe retry/recovery, no duplicate action      | Pending |                    |
| Cross-screen consistency  | Dashboard, appointments, patient, and Inbox agree              | Pending |                    |

## Observation and decision

- Queue failures:
- Notification failures:
- Webhook failures:
- PostgreSQL/Redis health:
- Support reports:
- Exposed hidden-capacity timestamps found: Yes / No
- Exposed secrets or patient data found in logs: Yes / No
- Open incidents and owners:
- Clinic owner sign-off and time:
- Release decision: Go / Extend observation / Roll back
- Decision notes:
