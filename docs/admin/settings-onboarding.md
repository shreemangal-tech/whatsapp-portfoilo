# Settings and onboarding

The admin Settings workspace is backed entirely by tenant-scoped APIs. It does not depend on seed data or browser-supplied clinic authorization.

## Sections

- **Setup progress** derives completion from the current clinic profile, active services, a genuinely bookable doctor with an assigned active service and saved schedule, opening hours, WhatsApp connection, and an active non-owner staff membership. It links directly to the relevant Settings, Services, or Doctors workspace.
- **Clinic profile** edits patient-facing identity, contact details, address, and IANA timezone.
- **Clinic information hours** supports multiple non-overlapping local-time intervals per weekday. The server validates ranges before replacing them transactionally. These patient-facing opening hours remain separate from each doctor's bookable schedule.
- **Booking rules** edits booking horizon and lead time, then shows five plain-language patient-message behaviors: booking confirmation, reschedule confirmation, cancellation confirmation, 24-hour reminder, and 2-hour reminder.
- **WhatsApp setup** shows clinic-safe connection health. In production, clinic users do not enter provider IDs, tokens, template names, placeholders, examples, categories, or approval settings.
- **Team & roles** lets owners add, update, deactivate, and reset passwords for
  managers, receptionists, and Doctors. A Doctor login is created only by
  selecting an active, unlinked Doctor profile; the UI suggests a clinic login
  ID, and the API atomically binds that login to the profile. New and reset
  accounts receive a one-time temporary password and are visibly marked until
  the staff member creates a private password at sign-in.

Doctor users are routed to a small own-scope workspace backed by `/doctor/me`
APIs. Their profile, appointments, schedule, and queue are resolved from the
authenticated User-to-Doctor link. Management navigation is not shown for a
Doctor account during this pre-permission-engine stage.

Team controls are owner-only. The setup guide therefore shows owners all six readiness steps and shows admins only the four clinic/profile/catalog steps they can complete. Clinic admins may change booking and reminder preferences. Technical WhatsApp connection and message-format management belongs to the Platform Owner/provider workspace. The API derives clinic access from the authenticated membership; it never trusts a clinic ID in a request body.

## WhatsApp test message

A test message can only use:

1. an existing conversation owned by the active clinic;
2. an active, approved, placeholder-free Meta Utility template explicitly assigned as `PATIENT_CONTACT` and owned by that clinic; and
3. a connected WhatsApp phone identity matching the conversation.

The action stages a normal outbound `TEMPLATE` message with the initiating owner as the sender, persists it, enqueues the durable outbound job, and records an audit event. This keeps test traffic inside the same provider, policy, status, and failure-handling path as operational messages.

## UX states

Every section includes loading, validation/error, pending, empty, and success feedback. At small viewports, the section navigation scrolls horizontally and forms collapse to one column without page overflow. Setup wording uses the clinic's editable timezone and currency rather than describing those configurable values as India-only.

The clinic UI never contains a template creator. It reads only `reminderReady` and `staffFollowUpReady` from a clinic-scoped capability endpoint. This prevents clinic admins and receptionists from seeing or changing provider implementation details while still explaining why a reminder toggle or after-24-hour follow-up may need provider setup.

The Platform Owner/provider workspace contains only database-backed, ready-made patient-message choices. It requires the platform role, selects the target clinic explicitly, revalidates the clinic on the server, and assigns the selected option to that clinic's WABA through the tenant-scoped template service and audit trail. It has no free-form template name, body, placeholder, example, category, or mapping fields. A normal clinic owner receives `403` from these platform routes.
