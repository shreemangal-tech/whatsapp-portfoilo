# Internal ordered Firebase booking workflow

The internal patient appointment coordinator is now locally verified under
ADR056; see [appointment conversation scope](NATIVE_APPOINTMENT_WORKFLOW.md).
The information coordinator is implemented under ADR057; see
[information conversation scope](NATIVE_INFORMATION_WORKFLOW.md). ADR058 adds
[patient handoff](NATIVE_PATIENT_HANDOFF.md). Complete notification intents,
portal-link delivery and registration remain pending.

ADR055 implements an internal executor and real deterministic booking flow on the
verified inbound and patient appointment plans. PostgreSQL remains available.
The executor has no production trigger registration yet. Booking, appointment,
information and handoff are internal modules; notification intents, real portal
links, signing setup and ordered retry/recovery still need to be completed before
the active native conversation consumer is registered. No HTTP operation is
added. This is not full Firebase backend acceptance.

## Ordering and current authority

New `whatsappAutomationJobs` records store `queueVersion: 1`, a Firestore server
`queuedAt` timestamp and the BOT automation epoch observed at projection. The
executor accepts only the earliest pending input for a clinic/conversation,
ordered by enqueue timestamp then document ID. Query reads and every input writer
share the clinic fence; multiple processes cannot advance state independently.
Observed projection revision changes do not discard otherwise valid input.

Legacy pending records are normalized before any input is consumed. Bounded
pages use their immutable document creation timestamps, persist a scan cursor,
and wait until the entire pending queue is normalized. A versioned record missing
its timestamp fails closed. Historical records without a captured epoch retain
compatibility and still require current epoch-bound state/grant validation before
any appointment action. Newly projected inputs are blocked across a human
takeover/resume cycle before even staging a reply.
Current clinic/plan/patient/connection/window checks remain mandatory. Stable
authority denials suppress the input only after a fresh check; unexpected errors
leave it pending. Trigger retries, recovery dispatch and operational review remain
part of the complete consumer's registration package.

## Signed current menus

The persisted workflow state binds clinic, conversation, patient, BOT epoch,
current state/draft, menu revision and expiry. Opaque action IDs are authenticated
with HMAC using an injected key of at least 32 bytes. No production sample key or
default is provided. Signing also binds the server-side action data; resource IDs
are still revalidated against current tenant data. An old menu cannot confirm a
replacement draft. Canonical signature encoding and constant-time comparison
reject tampering. Plain text cannot confirm an appointment.

Every new prompt replaces the menu revision. The flow supports restart/back,
paginated current services/doctors/available dates/slots or queue sessions, fresh
quote review and explicit confirmation. All list rows fit provider limits,
including Unicode names. Names, fees, schedules and connection identifiers come
from stored configuration, with no production sample records.

## Atomic booking

Confirmation prepares the existing patient booking/queue allocation domain plan
and durable BOT reply before applying writes. Appointment, token/counter,
reminders, event/audits, state, source completion and reply commit together. No
provider request occurs inside the transaction. Changed quotes require a new
confirmation; occupied slots, changed booking modes and unavailable resources
re-prompt using current data. Duplicate execution and competing patients use the
same fresh conditional overlap protection as staff booking.

This package stages the in-window confirmation reply. SYSTEM appointment
notifications and actual reminder delivery remain separate required work. Patient
appointment management, complete information/handoff, portal grants/status, Inbox
integration, remaining backend APIs and cloud acceptance remain pending.

## Verification

Initial focused integration was 3/11: booking tests compared the full 25-character
service name with the provider-limited 24-character title. Correcting the test
lookup and exposing a description resolves this; the repeat passes 11/11
(64.02s). Expanded signed-intake workflow/BOT/webhook/patient/queue regression
passes 89/89 (243.56s), including 14 booking workflow cases. Current grant units
pass 8/8 as part of native units 52/52.

Final affected integration passes 93/93 (254.98s), including all 18 workflow cases
after takeover-cycle, back, mode-change and Unicode additions. It proves real
signed intake through state/menu selections and atomic appointment/reply staging,
duplicate/concurrent confirmation safety, current prices/capacity, ordering,
legacy normalization, scope/expiry, takeover and crash rollback.

Workspace build 12/12, lint 20/20, strict typecheck 24/24, final native units 52/52
and retained API units 155/155 pass. Existing exported Functions HTTP/Firestore
runtime regression passes with live provider disabled. This is a regression check
of the existing API/triggers; no workflow trigger is registered or claimed as
verified. Local runtime uses host Node 26; deployed Node 24/cloud acceptance remains
pending. Browser E2E is not applicable until the complete public flow is enabled.
