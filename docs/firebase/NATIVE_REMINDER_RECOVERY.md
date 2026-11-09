# Retained reminder replay

`POST /api/v1/operations/reminders/:id/replay` resolves the existing reminder UUID
inside the authenticated clinic and returns the retained 201 QUEUED result.
WHATSAPP_MANAGE, current subscription/reminder features, strict empty input and
per-operator throttling apply. PostgreSQL remains available.

Recovery validates the deterministic reminder key and current appointment,
original schedule, queue anchor, policy, notification pointer and recipient.
Cancelled, moved, expired, superseded and uncertain sends are not revived. Before
a transport exists, recovery reopens durable notification staging and carries the
recovering actor into the eventual outbox. Existing notification staging gets a
fresh bounded attempt budget; reminder attempts and the audit preserve recovery
history. Pending or uncertain earlier notifications remain ahead of a new send.

Known-unsent messages reuse their transport under ADR076. Accepted delivery
failures reuse ADR077's fresh message/outbox attempts, root authority and historical
callback isolation. Current reminder and notification message pointers change
together with queued work and a REMINDER audit. A rejected recovery child can be
retried without replacing its accepted predecessor. Ordinary-message replay still
refuses reminder-origin sends. Recovering operator permissions/session are checked
again at dispatch; identity expiry follows the identity wall clock independently
of the injected appointment clock.

Signed current-message failures now update reminder failure visibility after prior
transport acceptance. Late historical callbacks cannot settle a fresh attempt;
cancellation remains terminal. The next automatic reminder checks the effective
recovery message when deciding whether a prior delivery is uncertain.

Initial focused integration passes 17/17 (77.70s). Final reminder/retention/outbound
integration passes 71/71 (240.38s), with the last malformed reminder case passing
separately (1/1, 8.93s); all 22 reminder cases are covered. Workspace checks and
exported Functions regression pass. The runtime checks registration/authentication
and missing resources with providers disabled; positive retries use direct
persistence/worker tests. Full evidence is in `docs/IMPLEMENTATION_STATUS.md`.
No live recipient/provider or existing production database is used in these checks.
