# Doctors, services, schedules, and patients

The main admin navigation exposes API-backed Doctors, Services, and Patients workspaces.

Owners and admins can create/deactivate doctors and services, assign doctors to services, and configure weekly doctor hours, breaks, closed-day leave, and exceptions. Receptionists receive the same operational catalog visibility but cannot mutate configuration; permissions remain enforced by the API.

Doctor and service cards are read-first summaries. Assignment checkboxes, schedule editors, detail forms, and deactivation controls remain collapsed behind one explicit **Manage doctor** or **Manage service** action so review does not look like permanent edit mode, especially on mobile.

The Patients workspace is a read-only appointment/communication directory with search, appointment counts, next appointment, and last-contact context. It is not a clinical record system.

All workspaces provide loading, empty, error, pending, and mutation feedback and reload when the active clinic changes.
