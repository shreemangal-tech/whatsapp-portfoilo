# ADR 058 — Patient reception handoff and bounded acknowledgement

Status: Accepted; internal handoff locally verified.

Preserve PostgreSQL. Extend the internal native conversation coordinator with a
current signed reception choice and explicit reception text intents from any BOT
workflow state. Commit the HUMAN transition, new automation epoch, cleared draft,
patient audit, source completion and one fixed SYSTEM acknowledgement together.
No public arbitrary SYSTEM-send endpoint is introduced.

Reuse the durable AUTOMATION outbound transport with an explicit HANDOFF purpose.
Existing jobs/receipts default to REPLY. Only the fixed text acknowledgement is
allowed for HANDOFF; no interactive/template content is accepted. The immutable
receipt binds the source input, purpose, content hash, delivery identity, old
source epoch and resulting HUMAN epoch. Dispatch still verifies signed-source
provenance, current patient, clinic, plan, messaging window and connection claims.
The sole acknowledgement is authorized in the exact unassigned HUMAN/HANDOFF
epoch created by that request. Staff takeover or BOT resume invalidates it. BOT
replies continue to require BOT mode and their original epoch.

Keep provider side effects outside transactions. Reuse delivery identity,
bounded retries and uncertain-outcome quarantine; never resend an uncertain
transport merely because the workflow input is retried. Subsequent HUMAN input
is persisted but suppressed from automation by the existing projection.

Workflow trigger/signing/recovery registration, appointment/reminder SYSTEM
intents, portal and cloud acceptance remain separate required work.

Final handoff integration passes 18/18 (60.22s). Retained BOT, information and
booking suites pass 26/26, 14/14 and 18/18; retained appointment passes 17/17 after
adding the detail-menu choice. Verification and runtime limitations are recorded
in `docs/firebase/NATIVE_PATIENT_HANDOFF.md`.
