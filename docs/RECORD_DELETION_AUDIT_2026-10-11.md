# Deletion controls audit — 11 October 2026

The previous UI branch was merged into `main` through
[PR 29](https://github.com/shreemangal-tech/clinic-whatsapp-receptionist/pull/29),
at `2560c16e2944950b90e00dd9019f014b65e6be36`. This package starts from that
main commit on `codex/deletion-controls`.

In this policy, “owner permanent deletion” means **Platform Owner**. Clinic
Owners and delegated staff with the appropriate write permission have reversible
removal and restoration. Permanent actions ask for the signed-in Platform
Owner's current password and the exact text `DELETE PERMANENTLY`.

## Module audit

| Module / record                                                       | Clinic action                                                          | Platform permanent action                                                                         | Policy / user access                                                                                                            |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Patients                                                              | New `deletedAt` flag; hidden from normal directory; restore available  | Removes appointments, portal access, reminders, conversations and messages together               | Patient details has Delete record; directory has Deleted records; active appointments and pending/uncertain sends block removal |
| Doctors                                                               | Existing inactive flag and domain restore rules retained               | Only inactive records with no appointment or queue-session history                                | Doctors header opens management; existing deactivate/profile controls remain                                                    |
| Services                                                              | Existing inactive flag and domain restore rules retained               | Only inactive records with no appointment history                                                 | Services header opens management; assignments/capacity rules remain in domain services                                          |
| Staff access                                                          | Existing disabled membership flag; restore through capacity validation | Removes that clinic membership and doctor identity link                                           | Staff access header opens management; Owner memberships protected; shared user account and other clinics retained               |
| Clinics                                                               | Platform directory removal uses `deletedAt` plus INACTIVE              | Removes operational graph only without payments, active appointments or unresolved sends/webhooks | Clinics directory opens management for all six resource types; restore returns INACTIVE pending explicit activation             |
| Plans                                                                 | Existing archive flag                                                  | Only unassigned archived versions                                                                 | Platform management; archived versions cannot be restored or edited; create a new version                                       |
| Appointments and token queue entries                                  | Existing cancellation and queue lifecycle                              | Related patient/clinic purge only                                                                 | Preserve transactional cancellation, reminder updates and queue semantics; no independent erase shortcut                        |
| Working hours, breaks, date exceptions and doctor/service assignments | Existing schedule replacement, exception removal and assignment update | Cascade only with an eligible unused doctor/clinic purge                                          | Keep existing scoped scheduling APIs and confirmations                                                                          |
| Inbox, conversations and messages                                     | Existing human/bot/closed operational lifecycle                        | Deliberate patient/clinic purge only                                                              | Preserve communication history during normal operational actions                                                                |
| WhatsApp connections and templates                                    | Existing connection disable and provider synchronization lifecycle     | Connection cascades with eligible clinic purge                                                    | Local deletion must not claim to delete a provider-managed template or disconnect an external account                           |
| Payments and subscriptions                                            | Existing explicit subscription lifecycle; receipts retained            | Receipts block clinic purge; assigned plans block plan purge                                      | No erase/edit shortcut for immutable receipts                                                                                   |
| Audit logs, security history and shared accounts                      | Retained                                                               | Retained                                                                                          | Clinic audit relation becomes nullable; original clinic identifier retained; shared identity is not tenant-owned                |

## Behavior and implementation

The UI uses shared MUI confirmation dialogs, loading/empty/error states, related
record counts, retry and responsive action spacing. Clinic UI never presents a
permanent-delete button. The platform panel exposes record and clinic selection,
current/deleted filters and pagination. The server remains the authorization and
deletion authority even if a client changes its displayed permissions.

New bookings revalidate the patient's undeleted flag under a database row lock.
Outbound staging also locks the patient and refuses deleted patients/clinics.
Inbound messages do not restore removed patients or send automated responses to
them. A genuine later contact after permanent patient deletion may establish a
new patient; old processed webhooks remain deduplicated.

Known purged outbound messages retain only clinic-scoped message UUID/provider
message identifiers. Delayed delivery/read callbacks can finish without recreating
message content. Unknown callback IDs still fail normally. These identifiers
cascade with clinic deletion. Audit logs retain actor, action, identifiers and
counts; no submitted passwords enter audit records.

All permanent operations verify the current password and account state inside
the transaction, then recheck counts/blockers and perform cleanup atomically.
Serializable/FK conflicts return a stable refresh-and-retry error rather than
proceeding with a stale preview. Existing doctors, services, staff and plan domain
services still enforce their established update/restore rules.

Migration `20261011110000_record_deletion` adds patient/clinic flags and indexes,
retained clinic audit identifiers and minimal purged-message references. Use
`pnpm db:deploy`; no destructive schema push. Local migration verification runs
against the dedicated `clinic_ui_ci_20261011_test` database. The same additive
migration was applied successfully to the verified local development target
`localhost:5432/clinic_receptionist`. User data is not purged by verification.

## Verification

- format: pass (`pnpm format:check`).
- lint: pass (10 root workspace tasks).
- typecheck: pass (12 root workspace tasks).
- build: pass (6 root workspace tasks).
- unit/component: pass (483 tests; 213 Admin and 154 API).
- integration: pass (252 tests: 239 API and 13 database, including 17 deletion tests).
- API E2E: pass (6 tests).
- browser: the full Windows Chromium sweep passed 103 cases and skipped one optional
  historical baseline capture. It found a 5px Patients action-row overflow at 320px;
  the row now wraps and all eight focused regression checks pass (four Patients
  widths plus four desktop/phone deletion journeys).
- hosted validation: tracked in [PR 30](https://github.com/shreemangal-tech/clinic-whatsapp-receptionist/pull/30),
  including the full Chromium suite and Edge/Firefox/WebKit boundaries and deletion journeys.
- final requirement audit: all six deletable resource types have scoped controls,
  restore policies, password-confirmed permanent eligibility checks and audit trails.
  Lifecycle-only records, receipts and shared identity remain governed by the matrix.
