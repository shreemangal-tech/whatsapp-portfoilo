# PostgreSQL reference and Firebase compatibility review

The retained PostgreSQL backend remains the reference. This review verifies its
code against disposable infrastructure and repairs concrete Firebase API
compatibility gaps. It does not declare full Firebase parity or production
acceptance.

## PostgreSQL verification

Verification used a newly created `clinic_firebase_parity_test` database on
localhost port 55439 and a separate Redis instance on port 56389, from
`infra/firebase/parity.compose.yaml`. The project containers and temporary data
were removed afterward. The existing database was not modified. ADR072 extracts
the pure appointment-status count mapping into a shared helper, preserving SQL
queries and response semantics; its three analytics integration cases pass on
the disposable database after all 32 migrations are applied.

| Check                                                                      | Result                    |
| -------------------------------------------------------------------------- | ------------------------- |
| Fresh migration chain                                                      | 32 migrations pass        |
| API integration                                                            | 239 cases, 35 suites pass |
| Database integration                                                       | 13 cases pass             |
| API E2E                                                                    | 6 cases pass              |
| Dedicated permissions, tenancy, plans, Doctor identity and staff passwords | 21 cases pass             |

These are local code/persistence checks, not a health inspection of the user's
live database or proof of real email/Meta deployment acceptance.

## Compatibility repairs

- Restore the existing frontend's `GET /api/v1/patient-portal/reschedule/options`
  URL. Keep the native `/reschedule-options` alias and its existing operation ID.
  Both call the same current session-bound availability service.
- Match retained 201 success responses for 19 appointment, Doctor, queue,
  conversation takeover/resume, new-link and queued staff message actions.
  Queued sends still return `QUEUED`; creation does not assert provider delivery.
- Add a current controller-to-native-OpenAPI audit with six regression cases and
  a CI gate. Historical S00 snapshots are preserved.

Run `pnpm firebase:parity` to check the current gap register,
`pnpm firebase:parity:report` to regenerate it and `pnpm firebase:parity:test` to
test the guard. Exit zero means no unreviewed drift; known gaps remain unfinished.
The tool compares route presence and success codes. Body/error/worker parity
requires separate domain and integration verification.

## Remaining differences

The current comparison finds 153 retained operations and 162 native operations:
151 share a retained method/path, while 11 are additional native aliases/progress/
recovery operations. There are two missing retained operations, grouped below.
See [the generated register](CURRENT_API_PARITY.md) for exact paths and the two
template setup/refresh processing-contract differences.

| Missing group                         | Operations |
| ------------------------------------- | ---------- |
| Metrics                               | 1          |
| Password-confirmed permanent deletion | 1          |

Automatic deterministic workflow consumer/recovery and scheduled reminder delivery
are now locally verified under ADR068/069; HTTP route counts do not account for
them. See [workflow runtime](NATIVE_WORKFLOW_RUNTIME.md) and
[reminder delivery](NATIVE_REMINDER_DELIVERY.md). Read acknowledgements and the
retained test-send API are locally verified under ADR070/071.
Dashboard, owner overview and appointment history are locally verified under
ADR072, including 13 native integration cases and three retained SQL cases. See
[analytics scope](NATIVE_ANALYTICS.md) for the intentional owner readiness rule.
The three payment routes are implemented under ADR073; native payments/billing
integration passes 22/22, final payments 12/12 and retained SQL payments 5/5.
See [offline payment scope](NATIVE_PAYMENTS.md).
The two clinic audit report routes are implemented under ADR074: native reports/
Inbox integration passes 22/22 and retained permission/report integration 5/5.
See [audit report scope](NATIVE_AUDIT_REPORTS.md) for legacy identity and metadata
adaptation and the credential boundary.
The failure directory and retained webhook replay are implemented under ADR075:
native operational/webhook integration passes 26/26 and retained operations 5/5.
Ordinary-message replay is implemented under ADR076/077 with immutable accepted
transport history. The retained SQL operations suite passes 5/5 again (20.74s) on
fresh disposable persistence after all 32 migrations; that temporary project was
removed. ADR078/079 implement dedicated reminder replay and raw payload retention;
their final native integration with outbound passes 71/71 plus a final metadata
guard case. Fresh retained SQL operations passes 5/5 (6.36s) after all 32 disposable
migrations; the temporary project was removed. See
[operational recovery](NATIVE_OPERATIONAL_RECOVERY.md).
Firebase deployment, real provider delivery, browser/proxy streaming,
Scheduler/IAM/index commissioning, Node24 acceptance and optional existing-data
import are separate gates. PostgreSQL remains available.

Firebase verification passes 159 affected integration cases across seven suites,
65 native unit cases, six parity-guard cases, native build/lint/typecheck and the
actual exported Functions runtime journeys. The runtime checks cover the retained
portal URL, aligned action responses and prior Inbox/live, notification and
WhatsApp behavior, with live providers disabled. Workspace unit checks pass all
17 tasks. This Windows runtime used Node26; cloud Node24 acceptance remains pending.
Detailed evidence is recorded in `../IMPLEMENTATION_STATUS.md` under FB-PARITY-015.
