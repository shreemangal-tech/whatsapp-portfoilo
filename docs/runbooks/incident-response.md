# Incident response

## First response

1. Assign an incident lead, timestamp, severity, and affected clinic/workflow without copying patient content.
2. Check API readiness, database/Redis provider status, failed-work metrics, error reports, and deployment changes.
3. Contain safely: pause worker replicas for repeated business actions, disable an affected WhatsApp connection, or restrict ingress. Keep PostgreSQL available unless integrity requires a write freeze.
4. Preserve correlation IDs, stable error codes, release ID, provider message IDs, and secret-free audit evidence.
5. Recover through the documented replay/restore path, validate tenant scope and idempotency, then monitor.

## Common incidents

- **Database unavailable:** stop rollout and workers, use managed failover/recovery, verify schema and readiness before resuming.
- **Redis unavailable/data loss:** keep webhook HTTP acknowledgements dependent on durable database persistence, restore Redis service, then replay pending/failed records from PostgreSQL. Never treat Redis restore as authoritative business state.
- **Meta outage/rate limiting:** stop manual bulk replay, preserve failed state, wait for provider recovery, then replay bounded items.
- **Credential exposure:** revoke/rotate provider, auth, database, Redis, metrics, and encryption credentials as applicable; retain old encryption keys only long enough to migrate stored ciphertext; review audit/log access.
- **Tenant/privacy incident:** immediately restrict affected access, preserve audit evidence, identify records/routes and exposure window, follow legal/privacy notification policy, and do not alter evidence outside the approved process.
- **Double-booking suspicion:** pause booking writes, inspect appointment/event records and exclusion-conflict evidence, resolve with clinic staff, and do not delete history.

Afterward, document cause, scope, timeline, corrective actions, tests/alerts added, and clinic communication. No clinical content belongs in the postmortem.
