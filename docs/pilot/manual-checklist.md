# Pilot clinic manual checklist

Use this only after the automated pilot command, migration status, backup restore drill, and production readiness checks pass.

- [ ] Owner and receptionist accounts use unique credentials and correct roles.
- [ ] Clinic identity, timezone, address, hours, booking horizon, lead time, and reminder policy are reviewed.
- [ ] Every active doctor, service, fee, duration, association, weekly schedule, break, leave, and exception is verified by clinic staff.
- [ ] Availability is spot-checked across daylight-saving boundaries where applicable.
- [ ] WhatsApp business identity and webhook subscription are verified with real Meta credentials.
- [ ] Required templates are approved, synchronized, mapped, and test-sent.
- [ ] The exact fragment link is opened successfully from Android WhatsApp, iPhone WhatsApp, WhatsApp Web, Chrome, and Safari; `/a` remains after the fragment is removed from history.
- [ ] Nginx redirects HTTP, passes the trusted HTTPS scheme, rejects `/a/*`, and its portal access log contains no credential or appointment data.
- [ ] Portal page/API responses have the reviewed CSP, no-store, no-referrer, noindex, framing, MIME, and permissions headers.
- [ ] One token-queue doctor completes reception and WhatsApp booking, queue advancement, cancellation, token-session rescheduling, reminder, and secure-link rotation without exposing internal capacity times.
- [ ] A consented tester completes booking, stale-slot handling, reschedule, cancellation, information, and handoff flows.
- [ ] Reception verifies inbox notification, assignment, read state, manual response, shared history, and explicit bot resume.
- [ ] Delivery, read, and failure statuses are visible; an intentionally recoverable failure is replayed through the operations path.
- [ ] A reminder is observed through the allowed template/window path; obsolete reminders disappear after cancel/reschedule.
- [ ] A second sanitized tenant cannot be accessed from the pilot users or IDs.
- [ ] Dashboard totals match sampled appointments and conversations in the clinic timezone.
- [ ] Desktop and mobile reception workflows are accepted for usability/accessibility.
- [ ] Metrics, error reporting, log redaction, alerts, backup/PITR, restore drill, and on-call ownership are confirmed.
- [ ] Clinic staff sign off on the appointment/communication privacy boundary and escalation process.

Capture findings as blockers, workflow feedback, or post-pilot enhancements. Do not widen V1 into clinical records or automated medical advice while resolving feedback.
