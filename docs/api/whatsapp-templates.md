# Patient-message option API

Clinic staff do not create WhatsApp templates. The platform maintains a reviewed, database-backed catalog of patient-message blueprints. A Platform Owner selects one predefined option for a clinic; the server converts it to the correct Meta template request, submits it to that clinic's WABA, stores the relationship, and audits the action.

The catalog is global reference data in `MessageTemplateBlueprint`. A clinic assignment is stored in the tenant-owned `MessageTemplate` row through `blueprintId`. Patient, doctor, appointment, fee, and schedule values are never stored in a blueprint. They are read from clinic-scoped PostgreSQL records when an operational message is sent.

## Clinic-safe readiness

`GET /api/v1/whatsapp/templates/capabilities`

Requires `CLINIC_READ` and returns only `{ reminderReady, staffFollowUpReady }`. It does not expose template names, placeholders, examples, provider categories, WABA IDs, or approval records. Clinic Settings uses this response to explain whether optional reminders and after-24-hour staff contact are available.

## List provider-managed choices

`GET /api/v1/platform/clinics/:clinicId/whatsapp/message-options`

Requires `PLATFORM_OWNER`. Returns friendly database-backed choices grouped by purpose with a title, language, description, preview, and one of these states:

- `NOT_SETUP`
- `WAITING_FOR_META`
- `READY`
- `NEEDS_ATTENTION`
- `OTHER_OPTION_ACTIVE`

The response deliberately omits the provider template name, placeholder mappings, Meta review examples, WABA identifiers, components, and credentials.

## Set up one choice

`POST /api/v1/platform/clinics/:clinicId/whatsapp/message-options/:optionId/setup`

Requires `PLATFORM_OWNER`. The server validates the clinic and active blueprint from PostgreSQL, prevents two active choices for the same purpose, derives the connected WABA from the selected clinic, submits the stored message format through the provider adapter, and persists the clinic assignment. Repeating the same request is idempotent.

The UI does not accept free-form template text. Adding or changing a system message requires a reviewed migration or provider-management release, so clinic users cannot accidentally create an invalid or unsafe message.

## Refresh Meta approval

`POST /api/v1/platform/clinics/:clinicId/whatsapp/message-options/refresh`

Requires `PLATFORM_OWNER`. The server synchronizes the clinic's WABA catalog, updates local approval states, marks provider-removed messages unavailable, writes the audit event, and returns only the same safe option view. Raw synchronized Meta templates remain internal.

## Operational use

`APPOINTMENT_REMINDER` messages use deterministic mappings stored in the blueprint. At send time, the reminder processor uses the real clinic-scoped patient, doctor, appointment, booking-reference, and clinic-timezone data. Fictional Meta-review examples are never sent to patients.

`PATIENT_CONTACT` is a fixed approved Utility message used by staff when the normal 24-hour WhatsApp reply window is closed. Conversation endpoints revalidate that the chosen message is approved, active, placeholder-free, assigned to the current clinic, and safe for this purpose.

All provider credentials remain encrypted at rest and are decrypted only inside the provider adapter call. They are never returned by these APIs or written to audit payloads and errors.
