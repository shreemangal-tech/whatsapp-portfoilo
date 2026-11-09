# Connection test-message API

`POST /api/v1/whatsapp/connection/test` accepts the retained conversationId and
templateId input and returns 201 with `{ messageId, status: "QUEUED" }`. An
optional UUID Idempotency-Key deduplicates repeated clicks/requests. IDs are
resolved from the authenticated clinic; no recipient phone or template text is
accepted from the client. Missing/ineligible templates use the retained
WHATSAPP_TEST_TEMPLATE_UNAVAILABLE error.

The action reuses the durable staff TEMPLATE queue, current configured approved
fixed PATIENT_CONTACT selection, rate policy, delivery ownership and uncertain
send handling. The message has a real USER sender, appears in the same Inbox and
atomically records WHATSAPP_TEST_MESSAGE_QUEUED in the clinic audit.

A server-owned CONNECTION_TEST purpose requires current WHATSAPP_MANAGE
permission at queue and dispatch. It can send while BOT or HUMAN mode remains
unchanged. Ordinary staff replies still require HUMAN mode and their normal
conversation-write permission. Revoking the management grant stops a queued test
before a provider call. Test and ordinary-reply idempotency authority are separate.

Local checks pass the five focused test-send persistence/HTTP cases (12.81s),
including concurrent requests, USER audit/history, mode preservation, independent
permission grants, revoked access, tenant denial, template validation and response
shape. The preceding full template/manual regression passed 68 retained cases.
Permissions use explicit staff management grants and revocation; OWNER access
continues to follow the shared permission policy.
Native lint/typecheck/build, workspace unit checks and six parity-guard cases
pass. Exported Functions runtime verification passes, including the new route's
disabled-transport guard and preservation of BOT mode.

Native OpenAPI has 141 operations. The current API comparison now lists 23 missing
retained routes and two asynchronous setup/refresh contract differences. Real
Meta delivery still needs a configured connection, approved template and an
explicitly authorized recipient; local tests use injected provider responses.
