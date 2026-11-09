# Native patient directory and operational history

Patient/reference dependency for the appointment work package, alongside the
retained PostgreSQL backend. See
[ADR036](../decisions/036-firebase-patients-and-history.md).

## Implemented API

All operations require session-bound Firebase authentication, current server
membership/permissions and the patients plan feature for the selected clinic.
`X-Clinic-Id` selects context; it never grants access.

| Operation                   | Permission    | Result                                                                                          |
| --------------------------- | ------------- | ----------------------------------------------------------------------------------------------- |
| POST `/api/v1/patients`     | PATIENT_WRITE | Validated contact creation, phone uniqueness and audit                                          |
| GET `/api/v1/patients`      | PATIENT_READ  | Up to 250 ordered matching contacts with actual appointment counts/previews                     |
| GET `/api/v1/patients/{id}` | PATIENT_READ  | Stored contact, latest 100 appointment-history rows, catalog references and latest conversation |

Creation accepts name, canonical WhatsApp E.164 and optional email. Names/phones
are trimmed according to shared validation; timestamps and ACTIVE status come
from the server. Unknown fields, including clinical/identity fields, are rejected.
There are no diagnosis, symptom, prescription, report or clinical-note columns.

## Identity and retention

A hashed phone claim is scoped beneath the clinic. Claim, patient, clinic gate
and success audit publish in one conditional commit. Concurrent attempts yield
one contact and one success audit; duplicates return PATIENT_ALREADY_EXISTS with
the stored patientId. Different clinics can use the same phone independently.

A gated lookup also detects existing rows without claims. Inconsistent or
malformed claims fail closed; they do not replace contacts or silently create a
second patient. Future messaging/import/appointment writers must preserve these
identity and clinic-gate invariants.

Removed contacts remain allocated until permanent deletion and stay out of normal
lists. As in the SQL detail service, authorized detail reads can still expose
retained operational history. Deletion/restore/purge APIs and blocked-recipient
messaging checks belong to later modules; this package does not fabricate them.

## Stored history

Counts use Firestore aggregate queries over actual appointment rows, including
all statuses. Directory previews use bounded/paged appointment queries, current
token entries/sessions and retained Doctor references. Empty aggregates avoid
unnecessary preview work. Search preserves name/email case-insensitive substring
and literal phone substring matching, scanning ordered pages until 250 matches or
exhaustion. Results use lastSeenAt descending and ID ascending.

Detail reads the latest 100 appointments in raw start/ID descending order and
counts all stored appointments. It revalidates Doctor/service, token entry/session
and conversation clinic/patient links. Missing or mismatched references fail
instead of inventing names or queue/history data. Inactive catalog resources
remain visible in retained history. Latest conversation selection uses stored
updatedAt and a deterministic ID tie break.

The shared pure patient-history/presentation helpers preserve SQL's distinction:
directory previews use time-slot start or queue-session end; detail classifies
upcoming by appointment/session end and HELD/CONFIRMED state. Queue presentation
uses the current session start. A cancelled future row is previous history but
does not become the last past visit. The 100-row detail limit also bounds its
Doctor/service history lists. None of these views reserve or create appointments.

## Verification and remaining scope

Native integration covers atomic duplicate contention, per-clinic phone reuse,
retention/claim corruption, search/order/250-row pagination, real counts and
100-row history, in-progress/cancelled boundaries, current queue timing, queue
preview pagination, latest conversation, referential denial, RBAC/plans,
revocation before commit, input/privacy validation and HTTP contracts.

Shared unit tests cover presentation, directory/detail boundaries, cancelled
history and bounded search. The retained SQL service uses the same pure detail
rules. Functions runtime smoke exercises contact create/search/detail/duplicate
responses and actual stored appointment history through authenticated HTTP.

Results are recorded in `IMPLEMENTATION_STATUS.md`. Index definitions are
included; deployed indexes/IAM, actual Node24/cloud cost/contention and browser
acceptance remain staging verification. Staff time-slot lifecycle is covered in
[native appointments](NATIVE_APPOINTMENTS.md). Staff and Doctor queue operations
are covered in [native token queues](NATIVE_TOKEN_QUEUES.md). Patient queue
reschedule/status, messaging, portal, remaining SaaS/deletion and deployment are still incomplete in the full
goal. No SQL data/schema deletion, production switch or real provider send occurs.
