# Firebase operational metrics

ADR082 implements retained `GET /metrics` with Prometheus text. Configure a
dedicated `METRICS_BEARER_TOKEN` through the approved deployment secret mechanism
and scrape with the exact `Authorization: Bearer <token>` header. Cloud modes
reject requests when the token is absent. Isolated emulators allow anonymous
scraping only when no token is configured; configured tokens are enforced there too.

The endpoint uses actual Firestore aggregate counts for failed/uncertain messages,
queued undispatched messages older than two/ten minutes, failed webhook events,
failed reminder records and waiting human handoffs. It intentionally covers the
dedicated backend project. It contains no clinic, patient, user, phone, body or
credential labels. Request labels use trusted router templates, normalized methods
and status codes; unknown URLs share a fixed fallback. Request counters/duration
sums belong to the current Functions instance and reset when it restarts.

Reads run concurrently with a ten-second response deadline. Unavailable/timed-out
persistence returns JSON 503 `METRICS_DEPENDENCY_UNAVAILABLE`; successful scrapes
alone receive the Prometheus content type. Do not treat an unavailable scrape as
zero failures. Required group indexes are in `firestore.indexes.json`.

See `docs/IMPLEMENTATION_STATUS.md` for verification. Secret provisioning, cloud
index deployment and instance-aware production scrape collection remain external
deployment work. PostgreSQL is preserved.
