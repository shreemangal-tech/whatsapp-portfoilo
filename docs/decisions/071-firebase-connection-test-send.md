# ADR 071 — Retained connection test-send API

Status: accepted; locally verified.

Preserve PostgreSQL and implement its POST /whatsapp/connection/test contract:
conversationId/templateId input, 201 queued messageId/status response. Reuse the
existing durable staff-template sender, current approved fixed PATIENT_CONTACT
configuration, idempotency/rate policy and delivery ownership. No direct provider
call, arbitrary recipient or client-selected template content is introduced.

Capture a server-owned CONNECTION_TEST purpose on STAFF jobs. Queue and each send
lease require current WHATSAPP_MANAGE authority, rather than the ordinary reply
permission. Test messages may target BOT or HUMAN conversations without changing
their mode, matching the retained setup action. Ordinary manual replies still
require HUMAN ownership. Template-only content is enforced for this purpose.
The recipient, connection, template and sender session are revalidated at dispatch.

Use the existing tenant-scoped message history, live updates and atomic audit,
with the retained WHATSAPP_TEST_MESSAGE_QUEUED action. Test-purpose fingerprints
cannot reuse an ordinary reply's idempotency authority. Verify route contracts,
tenant/RBAC isolation, mode preservation, revoked permissions and safe retries.

Five focused test-send cases pass (12.81s); 68 retained template/manual cases
passed in the preceding regression. Staff management grants and revocation are
verified under the shared permission policy; OWNER authority is preserved.
Workspace units pass all 17 tasks, native lint/typecheck/build and six parity
guard cases pass. Actual exported Functions smoke verifies the new route's
disabled-transport guard without changing BOT mode. OpenAPI has 141 operations;
the current register has 23 missing retained routes and two async contracts.
Real Meta acceptance and Node24/cloud commissioning remain separate gates.
