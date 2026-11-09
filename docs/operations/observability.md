# Observability

## Logs and correlation

The API emits structured JSON logs. Every HTTP response includes `X-Request-Id`; a valid inbound request ID is preserved and otherwise a UUID is generated. Logs redact authorization and cookie headers, passwords, provider credentials, webhook tokens/signatures, and encryption keys. Do not add request bodies or patient message content to logs.

Unhandled server errors are reported with the request ID and status while the client receives the stable `INTERNAL_SERVER_ERROR` response. `SENTRY_DSN` enables the optional Sentry-compatible envelope reporter. Reporting has a short timeout and cannot fail the request path.

## Metrics

`GET /metrics` exposes Prometheus text outside the versioned API prefix. Production fails closed when `METRICS_BEARER_TOKEN` is missing and requires `Authorization: Bearer <token>` when configured.

Available series include:

- `clinic_api_requests_total` and request duration sum/count, labelled only by method, controller route, and status;
- `clinic_failed_outbound_messages`;
- `clinic_uncertain_outbound_messages`;
- `clinic_pending_outbound_messages_warning` for `QUEUED + NOT_STARTED` outbound messages older than two minutes;
- `clinic_pending_outbound_messages_critical` for `QUEUED + NOT_STARTED` outbound messages older than ten minutes;
- `clinic_failed_webhook_events`;
- `clinic_failed_reminders`;
- `clinic_handoff_waiting`.

Labels deliberately exclude clinic, user, patient, conversation, appointment, and provider IDs to prevent sensitive/high-cardinality telemetry.

## Initial alerts

Alert when readiness is unavailable for 2 minutes, the pending-outbound warning gauge is above zero, any failed-work gauge remains above zero for 5 minutes, server-error rate exceeds 2% for 5 minutes, or handoff waiting exceeds the clinic's staffed threshold. Page when the pending-outbound critical gauge is above zero or on sustained database/Redis readiness failures. Monitor BullMQ queue depth and failed jobs plus worker process heartbeat at the infrastructure layer; those states do not live in PostgreSQL. Route individual business failures to the operations queue for review.

Correlate an incident by request ID, then use the clinic-scoped failure API. Never copy raw provider payloads or credentials into an incident ticket.
