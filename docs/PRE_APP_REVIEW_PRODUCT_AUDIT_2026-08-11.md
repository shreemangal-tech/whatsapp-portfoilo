# Pre-App-Review Product Audit

Audit date: 2026-08-11

## Outcome

The template, Inbox, and WhatsApp flows are separated by user responsibility. Clinic users configure message behavior without seeing Meta implementation details; only the Platform Owner/provider manages message formats and approval status. The audit also removed a workflow loophole: Meta Utility templates were previously treated as operational merely because they were approved and had no local parameter mappings.

The corrected rule is explicit:

- `APPOINTMENT_REMINDER` is used only by the deterministic reminder engine for confirmed future appointments.
- `PATIENT_CONTACT` is a fixed approved message staff may use after Meta's 24-hour normal-reply window closes.
- `UNASSIGNED` means the app does not use the template for reminders, Inbox, or test sending.

No template name, patient name, doctor name, clinic name, fee, phone ID, or WABA ID is used as a runtime authorization or workflow shortcut.

## What was audited

- production source hardcodes, excluding tests, generated code, migrations, and documentation;
- clinic message preferences, provider approval status, hidden samples, and developer controls;
- Inbox open-window and closed-window reply behavior;
- API template creation, synchronization, assignment, test sending, and tenant scope;
- reminder parameter resolution from PostgreSQL;
- Meta's current template, webhook, and 24-hour messaging rules;
- desktop rendered UI with a temporary audit-only clinic owner account, removed after testing.

## Corrections made

### Template classification

- Added `PATIENT_CONTACT` as a first-class deterministic purpose.
- Operational counts now include only assigned Meta Utility templates.
- Imported Meta samples and marketing/order templates remain `UNASSIGNED` and hidden.
- Inbox lists and sends only active, approved, clinic-owned `PATIENT_CONTACT` templates.
- Developer test sending uses the same category/provider/purpose restrictions.
- The backend rejects bypass attempts involving marketing, unassigned, reminder, cross-tenant, inactive, pending, or parameterized templates.

### Provider-controlled setup

- Clinic owners and receptionists cannot create, assign, synchronize, or change templates.
- Platform Owner routes require the provider role and an explicit clinic selection.
- The API remains authoritative and rejects BODY placeholders or data mappings for `PATIENT_CONTACT`.
- Only `APPOINTMENT_REMINDER` may retain appointment-data mappings.
- Clinic users receive only safe readiness booleans for reminders and staff follow-up.

### Reminder data

- The template stores placeholders such as `{{1}}`, not a real patient's data.
- The local mapping stores meanings such as patient name, doctor name, and clinic-local appointment time.
- At reminder execution, the API reads the confirmed appointment and related records from PostgreSQL and constructs Meta parameters.
- Review examples are now `Sample Patient`, `Example Doctor`, and `15 January at 10:00 AM` and are labeled never to contain real patient data.

### Role and UI clarity

- The clinic Settings page contains no create-template, template-name, placeholder, example, category, assignment, or Meta-status controls.
- Clinic staff see five understandable patient-message behaviors. Booking, reschedule, and cancellation confirmations are always on; 24-hour and 2-hour reminders are the two optional choices.
- The clinic UI receives only two safe readiness booleans from the API.
- The Platform Owner workspace now owns message creation, mapping, clinic selection, and **Refresh status**.
- Local development warnings no longer guess that a number is a Meta test number from a `1555` prefix or account-name text.
- Unassigned/non-operational Meta samples are hidden from the provider catalog and every clinic-facing workflow.
- Inbox closed-window guidance asks for a starting message and directs missing setup to the provider; it never tells receptionists to create templates or replace tokens.

## Hardcode assessment

The following are intentional configuration or UI defaults, not clinic business data:

- `en_US` as the initial language selection;
- editable template names `appointment_reminder` and `patient_contact`;
- local development origins such as `localhost:3000` and `localhost:3001`;
- India-first onboarding options such as `Asia/Kolkata` and `INR`.

Clinic identity, doctors, services, fees, schedules, patients, appointments, WABA IDs, phone IDs, and live template parameters come from tenant-scoped persisted data. Meta sample template names are not recognized or trusted by name.

## Meta behavior verified

Meta's official WhatsApp materials confirm:

- free-form replies are allowed within the 24-hour customer service window; outside it, an approved template is required;
- templates are WABA assets that can be created, listed, edited, and deleted through the management API;
- message delivery state is reported by webhook using provider message IDs; and
- template approval updates can be delivered as `message_template_status_update` webhook events.

Primary references:

- [WhatsApp Business Policy](https://whatsappbusiness.com/policy/)
- [Meta WhatsApp Business Platform official Postman collection](https://www.postman.com/meta/whatsapp-business-platform/overview)
- [Meta template API collection](https://www.postman.com/meta/whatsapp-business-platform/folder/lczy75a/templates)
- [Meta template-approved webhook example](https://www.postman.com/meta/whatsapp-business-platform/request/enu4z5g/message-template-approved)

## Known boundary

The current V1 processes inbound `messages` events and outbound sent/delivered/read/failed statuses. It does not yet process `message_template_status_update` automatically. The Platform Owner/provider refreshes approval state using **Refresh status**. This is a visible supported workflow, not a silent background promise.

Production acceptance still depends on Meta-controlled business verification, advanced permission approval, real WABA/phone ownership, billing, approved templates, and a stable public HTTPS webhook URL.

## Verification evidence

- full unit suite: 139 passed;
- lint: all 6 packages passed;
- strict typecheck: all 6 packages passed;
- production compilation/build paths: passed;
- targeted fresh-database integration: 18 passed across provider template permissions, tenant isolation, clinic capability, and onboarding;
- migrations: all 12 applied to the disposable database;
- disposable database: removed after tests;
- live desktop clinic Settings, clinic Dashboard, and Platform Owner message-setup audit: passed;
- temporary audit user: removed after visual verification.

## Second App Review video: `whatsapp_business_management`

Record a separate short video, around 2–4 minutes. Voice is optional; clear cursor movement and short text captions are enough. Do not show access tokens, verify tokens, passwords, `.env`, browser developer tools, or real patient data.

1. Sign in as the **Platform Owner**, not as a clinic owner or receptionist.
2. In **Clinics**, select one clinic from the clinic directory and show its focused details.
3. Explain that this provider-only page assigns a reviewed, database-backed message option to the selected clinic's WABA; clinic staff see only reminder preferences.
4. Under **Patient messages**, choose **Appointment reminder**.
5. Show the ready-made language choices and patient-facing preview. Explain that the provider does not type template names, placeholders, mappings, or examples in this UI.
6. Select one option and choose **Set up selected message**.
7. Show **Waiting for Meta**. The backend has submitted the stored blueprint to the selected clinic's WABA and retained the clinic assignment.
8. Select **Check approval**. If an already approved message exists, show its **Ready** state; do not wait during the recording for a new submission to be approved.
9. End with the selected clinic and friendly patient-message status visible. Never show access tokens, verify tokens, passwords, `.env`, raw Meta catalogs, or developer tools.

This management video does not need human takeover. Human takeover belongs in the separate `whatsapp_business_messaging` demonstration only if it helps show the real messaging use case.
