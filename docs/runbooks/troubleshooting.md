# Operational troubleshooting

## API not ready

Check `/health/live` first. Readiness identifies PostgreSQL or Redis failure without revealing connection strings. Verify platform DNS/TLS/network policy, managed-service status, secret versions, migration status, and pool limits. Keep `REDIS_REQUIRED=true` in production.

## Webhooks not arriving

Confirm stable HTTPS routing, Meta callback subscription, verify-token match, app secret, raw-body preservation, WABA subscription, and phone-number ID ownership. Invalid signatures must remain rejected. Use stored webhook timestamps and event hashes rather than asking for patient payload screenshots.

## Messages/reminders failing

Inspect metrics and the clinic-scoped operations failure API. Validate connection status, token permission/expiry, messaging window, approved template name/language/mappings, recipient format, and Meta status. Correct the cause and replay a bounded item through the owner-only endpoint; do not publish Redis jobs manually.

## Worker backlog

Confirm exactly one intended worker deployment is active initially, Redis eviction is disabled, latency/resources are healthy, and jobs are not repeatedly failing. Scale workers only after processors' idempotency and provider limits are considered. PostgreSQL records remain the reconciliation source.

## Admin cannot reach API

Verify the admin artifact's build-time `NEXT_PUBLIC_API_BASE_URL`, API CORS `ADMIN_BASE_URL`, HTTPS/proxy settings, CSP `connect-src`, cookie domain/security, and browser network response. Rebuild the admin artifact when the public API origin changes.

See [queue recovery](../operations/queue-recovery.md) and [observability](../operations/observability.md) for detailed recovery and alert guidance.
