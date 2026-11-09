# ADR 053 — Patient appointment plans for native workflows

Status: Accepted; internal plans locally verified. Full workflow remains pending.

The deterministic native workflow needs patient appointment mutations in the
same conditional transaction as state/source completion and reply staging.
Do not fabricate a Firebase staff user or borrow an owner's privileges. Preserve
the retained PostgreSQL backend and current native staff/Doctor API behavior.

Extend the existing appointment/queue prepared domain plans with an explicit
PATIENT actor. An internal patient adapter derives the patient from the verified
pending input and current BOT context provided by ADR052, and checks appointment
entitlements in the same transaction. It accepts no patient ID, user ID or actor
from transport input. No public patient mutation endpoint is added by this package.

New appointments record WHATSAPP_BOT, null createdByUserId and PATIENT events/audits
with the actual patient/source job. The existing fresh capacity, scoped reference,
active-resource, transactional overlap, queue counter and reminder rules remain
the only mutation path. Quoted currency, duration and fee must match fresh terms
before a patient booking can commit; a missing/changed quote requires confirmation
again. Staff creation remains unchanged and does not acquire this new quote gate.

Patient moves/cancellations must match the appointment's current patient and clinic
and occur before the original start time. Patient actors cannot complete/no-show
appointments. Time-slot reschedule remains atomic, retains the existing fee and
rebuilds reminders. Queue creation uses the existing fresh allocation/capacity plan;
queue cancellation updates its linked entry. Internal patient queue-session move
plans are now locally verified under ADR054. The actual ordered workflow consumer
and portal integration remain required subsequent work.

Prepared plans perform all reads before apply, so workflow state, appointment,
reminders, source completion and reply can commit together. These are internal
plans, not a self-contained confirmation flow: the real deterministic consumer
must validate the current signed action/confirmation state and serialize inputs.
It must not apply two domain actions for one source or replay a processed source.

Verify patient attribution, same-phone cross-clinic isolation, another patient's
appointment IDs, current source/plan/mode changes, stale terms/availability, atomic
rollback with reply staging, reminder invalidation, queue counter/cancellation and
concurrent booking. Retain staff/Doctor/queue regression and actual Functions
journeys. Booking notifications, SYSTEM intents, full workflow/portal/UI and cloud
acceptance remain part of the active full-backend goal.

Local evidence: affected patient/appointment/Doctor/queue/BOT integration 79/79
(244.11s), including 15 patient cases; workspace build 12/12, lint 20/20,
typecheck 24/24, native units 44/44, retained API units 155/155 and actual
Functions runtime regression pass. No new public endpoint or consumer is enabled.
