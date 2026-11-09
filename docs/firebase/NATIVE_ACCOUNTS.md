# Firebase login and accounts

The native backend implements all nine retained authentication operations. These
use the existing shared contracts and are listed in `NATIVE_OPENAPI.json`.

| Method | Route under `/api/v1`          | Behavior                                                                                 |
| ------ | ------------------------------ | ---------------------------------------------------------------------------------------- |
| POST   | `/auth/login`                  | Email or login ID, Argon2 password, device-bound access token and refresh cookie         |
| POST   | `/auth/refresh`                | Atomic single-use rotation, absolute session expiry                                      |
| POST   | `/auth/logout`                 | Revoke this device and clear its cookie                                                  |
| GET    | `/auth/me`                     | Current public user, no credential fields                                                |
| POST   | `/auth/change-password`        | Replace a required temporary password, preserving this device and revoking other devices |
| POST   | `/auth/owner/activate/request` | Generic response, encrypted durable activation mail                                      |
| POST   | `/auth/owner/activate/confirm` | Single-use activation and password setup                                                 |
| POST   | `/auth/forgot-password`        | Generic response for eligible Clinic Owner recovery                                      |
| POST   | `/auth/reset-password`         | Single-use reset, sibling-link and all-device invalidation                               |

Staff recovery uses the existing authorized Team temporary-password reset flow;
it does not expose staff to the public Clinic Owner recovery endpoint. Platform
bootstrap, clinic owner invitation/resend/email correction, Team/Doctor identity
provisioning and provider-outage recovery are implemented under ADR028–032.

Account authority comes from current private user/session/membership records.
Client clinic IDs, privilege claims or another user's session ID cannot grant
access. Email/login ID claims are checked against the current profile at login
and transaction commit. Owner credential confirmation and mail claims also verify
current email ownership. Passwords, tokens and provider errors are not audited or
returned as account metadata. Mail requires explicit configuration and reports
`MAIL_PROVIDER_NOT_CONFIGURED` when unavailable.

Verification covers real isolated Auth/Firestore emulator persistence, concurrent
session rotation, one-use links, identity changes, owner eligibility, tenant/RBAC
boundaries, staff/Doctor provisioning, reset/revocation, strict input validation,
origin/cookies and full HTTP recovery/forced-password journeys. Current results
are recorded in `../IMPLEMENTATION_STATUS.md`.

Local module completion is separate from deployment. Real mail delivery, Firebase
custom-token IAM, HTTPS same-site browser acceptance, Scheduler/index deployment
and optional existing-account import require environment commissioning. Permanent
clinic deletion and its password confirmation belong to the deletion module.
PostgreSQL is preserved.
