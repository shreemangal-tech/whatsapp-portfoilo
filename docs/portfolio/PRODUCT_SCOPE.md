# WhatsApp Portfolio — V1 product scope

## Product

A personal WhatsApp receptionist for a **single business owner per tenant**. Examples: CEO, consultant, freelancer, individual salon professional. SaaS supports many separate businesses, but each business has one bookable owner and one connected WhatsApp Business number. This is **not** the multi-doctor clinic product.

Owners can enable OpenRouter to match unmatched WhatsApp questions to published business profile facts and saved answers. The calendar handles live availability and booking decisions.

## Owner journey

1. Owner logs in with existing secure authentication (platform provisions tenant/owner).
2. Owner sets display name, business type, short description, email, phone, timezone, location and service/meeting types.
3. Owner configures one calendar: working hours, breaks, exceptions, buffers, lead time, booking horizon, and booking policy.
4. Owner connects **their own** WhatsApp number using verified Meta integration. Status becomes CONNECTED only after every required step succeeds.
5. Owner previews the menu and runs a test before going live.
6. Owner uses four screens: **Today, Inbox, Calendar, Settings**.

## Customer journey

- Book a meeting/appointment: select a meeting type, date, and live slot; confirm identity and booking.
- My bookings: view, cancel, reschedule using existing safe workflows.
- Business inquiry: guided form for name, business/company (optional), inquiry topic, message and preferred contact, then owner receives a structured new-lead notification.
- Business information: verified configured description, hours, services, price _if configured_, location/contact.
- Talk to owner: save an owner-contact inquiry and acknowledge it while allowing later customer questions or meeting requests. Unverifiable AI questions also create an owner-visible case before the fallback is sent. Actual owner/staff takeover switches the conversation to HUMAN and pauses automated replies until the owner resumes them.

## Booking policy

- **Approval required:** default for executives/consultants. Request is not a confirmed booking until accepted by the owner; acceptance must re-check availability atomically. An expiry/rejection releases any held slot.
- **Instant confirmation:** for solo salons or others opting in; fresh transactional no-overlap check before confirmation.
- **Inquiry only:** disables public booking without disabling inbox/inquiries.
- No doctor selection, staff assignment, multi-resource scheduling, token queues, or auto-booking onto arbitrary staff.
- A business has exactly one active bookable resource. During compatibility migration the existing doctor-like resource may be an _internal implementation detail only_, never exposed as a person-choice UI. Do not silently provision a duplicate owner resource.

## Business inquiry

- Independent from appointments. A customer can inquire without booking.
- Capture consent-aware minimal information, timestamp, WhatsApp conversation reference and status NEW / CONTACTED / QUALIFIED / CLOSED.
- Owner can mark status, add a private note, reply in inbox, and see source history.
- No unsolicited broadcasts or scraped-contact outreach.

## Technical reuse

- Reuse tested Receptionio identity/session, membership security, Meta connection and signature validation, idempotent durable inbound/outbound processing, message statuses, live inbox, deterministic scheduling, reminder cancellation, audit and rate limiting.
- Portfolio uses PostgreSQL for application persistence.
- Keep internal `clinicId` identifiers while migrating; expose **Business** labels in the new UI and new contracts. Never accept a tenant ID from the browser as authorization.
- Preserve existing data compatibility and avoid destructive schema changes.

## Product guardrails

- Keep the OpenRouter key on the backend. Send a bounded current question and published business facts.
- No pretending a test WhatsApp number is production-connected.
- No fictional calendar integrations: Google/Outlook sync is later work requiring OAuth and conflict tests.
- No promise of payment/deposit capabilities in V1.
- No medical or clinical vocabulary in customer-facing UI/WhatsApp.
- No production mock data and no hardcoded company, personal name, phone, service or timezone.
- Dates are stored as UTC and displayed in owner's IANA timezone.
- No cross-tenant reads/writes or duplicated booking on concurrent requests.
