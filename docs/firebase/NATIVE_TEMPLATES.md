# Native WhatsApp template catalogue

This is FB-WHATSAPP-011H3A under ADR049, part of the separate Firebase backend.
PostgreSQL remains intact. This package reads actual provider approvals and
configured message options. Creation/setup and approved staff template dispatch
are locally verified separately under ADR050/051; see
[setup scope](NATIVE_TEMPLATE_SETUP.md) and [staff sends](NATIVE_TEMPLATE_SENDS.md).

## API

| Method | Route                                                                 | Access / result                                                                                                |
| ------ | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/whatsapp/templates/capabilities`                             | Current clinic `CLINIC_READ`; three workflow-readiness booleans                                                |
| GET    | `/api/v1/platform/clinics/:clinicId/whatsapp/templates`               | Current Platform Owner; safe provider metadata                                                                 |
| GET    | `/api/v1/platform/clinics/:clinicId/whatsapp/message-options`         | Current Platform Owner; configured option previews/status                                                      |
| POST   | `/api/v1/platform/clinics/:clinicId/whatsapp/message-options/refresh` | Current Platform Owner plus operational `WHATSAPP_MANAGE`/plan/ready connection; strict `{}`; **202** sync DTO |
| GET    | `/api/v1/platform/clinics/:clinicId/whatsapp/template-operations/:id` | Current Platform Owner; clinic-scoped redacted progress                                                        |

Refresh is asynchronous in the native API. Poll until SUCCEEDED, FAILED or
SUPERSEDED, then refetch metadata/options. The retained SQL endpoint still returns
its original immediate 200 aggregate. Existing frontend code is not switched by
this package; native client adaptation remains pending. OpenAPI records both the
202 response and the progress schema. Public evidence omits provider components,
examples, credentials, cursors, leases and actor/session internals.

## Persistence and recovery

- `whatsappTemplateSyncJobs/{id}` is a private leased read journal. The written
  trigger processes due PENDING pages; the minute sweep recovers expired reads.
  Page reads use captured credentials in memory only, with current authorization
  checked before reading and again before committing the response.
- `clinics/{id}/templateCatalogue/main` selects a complete immutable snapshot for
  the current Meta app/WABA. Refresh queueing clears trust. Failure retains the
  prior snapshot pointer for history but grants no approval readiness. Connection
  account changes immediately hide stale evidence and counts.
- `templateSnapshots/{syncId}/templates/{identityHash}` holds immutable actual
  provider facts, bounded to 100 rows/page, 20 pages and 64 KB/fact. Final publication
  is atomic; partial pages cannot enable a workflow. The bound fits the shared
  adapter's 450-operation limit, including updates of 100 existing bindings.
- Clinic `templateIdentities` and `messageTemplates` retain stable IDs and local
  settings. A completed snapshot marks absent provider identities DISABLED when
  read. First adoption requires configured exact identity/body/footer/category;
  readiness also requires active configuration, compatible mappings, approved
  UTILITY content, entitlement and the current ready connection.
  If an operator renames an option's provider identity, option display selects its
  current name/language and retains the old binding as history.
- Every production binding/fact writer updates the clinic query gate. Reference
  configuration and connection/session/plan reads are included in conditional
  commits. Direct browser Firestore access remains denied.

Known retryable reads back off at least ten seconds initially and honor bounded
Retry-After, up to 600 seconds and five attempts/page. Expired 120-second leases
may be reclaimed; late old responses cannot publish. Duplicate pages, cursor
cycles, bounds violations or revoked authority terminate without publishing.
No worker sends messages or mutates provider assets.

## Configure message options

Use an operator-reviewed JSON file containing `{ "items": [...] }`. Each item
requires `id` (UUID), unique `code`, `title`, `description`, `languageLabel`,
`isActive`, `sortOrder`, and `input`. `input` uses the shared create-template
contract: configured `name`, `languageCode`, `bodyText`, optional `footerText`,
`category: "UTILITY"`, `purpose`, `parameterMappings` and `exampleValues`.
Purpose must be APPOINTMENT_REMINDER, APPOINTMENT_CONFIRMATION or PATIENT_CONTACT.
Placeholder and purpose restrictions match the retained backend. IDs, codes and
provider name/language pairs must be unique. The complete directory is at most
500 items and 256 KB. No example file is applied automatically.

After building:

```powershell
pnpm --filter @clinic/firebase-functions templates:import approved-options.json --check
# Explicit operator configuration, with the normal validated demo/cloud environment:
$env:FIREBASE_REFERENCE_OPERATOR = 'reviewed-operator-identity'
pnpm --filter @clinic/firebase-functions templates:import approved-options.json --apply
```

`--check` only validates the local file. `--apply` replaces the directory and writes
a reference audit, using the same guarded project configuration as the backend.
It never grants Meta approval. No cloud apply was performed during implementation.

## Verification and remaining work

The clean full native suite passes **330/330 in 679.39s**, including all 26
catalogue cases. This covers current authority/plan/revision changes, isolation,
100 concurrent refresh requests, competing worker claims, maximum page commits,
partial publication, content/category approval checks, renamed option history,
duplicate/cyclic pages, bounded retry and expired/late leases. Earlier focused
catalogue/connection coverage passed 44/44 before the final two added cases.

Native units 40/40, shared contracts 104/104 and retained API units 155/155 pass.
Workspace build/lint/typecheck pass. Actual Functions HTTP routes, redacted
progress and the Firestore sync trigger pass with live provider disabled, as do
the earlier runtime journeys. Positive provider reads use captured transports in
integration tests. The local `templates:import ... --check` command also passes;
no cloud apply was performed. Native OpenAPI has 114 unique operations.

The initial full run finished 328/329 in 738.58s: the unchanged 100-token booking
race exceeded its 180-second limit while other local checks overlapped. A first
isolated command matched no tests and is not passing evidence. The corrected
isolated race passes in 135.14s (136.71s total), and the clean full repeat above
passes without overlapping builds/checks. No test limit or assertion was changed.
The emulator uses local Node26 while the configured cloud runtime is Node24;
scheduled Pub/Sub callbacks are ignored locally, with due-work recovery invoked
directly in integration. Cloud scheduling/IAM/index and real Meta acceptance
remain unverified.

Pending: BOT/SYSTEM/interactive sends, workflow selection,
reminder/confirmation delivery, native frontend polling and Inbox integration,
live provider approval checks, cloud IAM/index/Scheduler acceptance and deployment.
The full Firebase backend goal remains incomplete.
