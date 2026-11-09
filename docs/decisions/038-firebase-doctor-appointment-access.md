# ADR 038 — Doctor appointment access in Firebase

Status: Accepted and verified locally; cloud acceptance pending.

Implement the two retained Doctor appointment contracts before extending Doctor
queue actions. List and complete/no-show use the existing appointment query,
serialization, lifecycle, reminder, event and audit implementation. Do not
duplicate booking rules or confer clinic-wide appointment permissions.

Resolve Doctor context from current user/session, active membership, stored
Doctor linkage and the appointments entitlement in the SAME conditional
transaction. A caller-supplied Doctor selector is rejected. Foreign appointments
and foreign cursors return APPOINTMENT_NOT_FOUND without exposing their payload.
Fence the link and authorization again at commit through the existing protocol.

Own transitions accept only COMPLETED or NO_SHOW; token appointments still
require the dedicated queue action. Staff routes retain their permission checks.
No Doctor cancellation, reschedule or creation endpoint is invented. PostgreSQL
controllers/storage remain available; shared request validation is additive.

The full queue lifecycle, portal/messaging/notification delivery, cloud acceptance
and complete Firebase backend remain unfinished.
