# Release runbook

## Go/no-go

- CI is green: format, lint, typecheck, unit, integration, E2E, dependency audit, builds, migrations, and container builds.
- `pnpm test:pilot` passes against an isolated current schema.
- release notes identify migrations, environment changes, operational risk, and rollback-compatible image.
- backup/PITR, Redis persistence, Sentry, metrics, alerts, log redaction/retention, HTTPS, CSP, CORS, and secret-manager values are verified.
- the pilot clinic checklist and a named operator/on-call owner are ready.

Follow the deployment sequence, then smoke-test health/readiness, login, dashboard, appointments, inbox, doctors, services, patients, settings, and tenant boundary with sanitized accounts. Verify one webhook and queue cycle only when real Meta credentials/consent are available.

Record CI and production evidence separately. CI proves only that the source revision passed automated engineering gates. The deployment record must contain the deployed Git SHA; API, worker, and admin image tags; migration result; `/health/ready`; worker, Redis, PostgreSQL, and Nginx health; Meta callback verification; one real inbound and outbound message; one completed booking; and the visible token number for a token-queue clinic. Do not mark production verified from a CI result alone.

## Rollback

Stop the worker first if business actions are failing. Roll the admin/API/worker back to the last schema-compatible immutable images. Never roll the database backward ad hoc. If the new migration is incompatible or corrupting, freeze writes and follow backup/restore or ship an approved forward fix. Reconcile queued/failed work from PostgreSQL after stability returns.

Declare completion only after alerts remain quiet through the observation window and operational failure counts are understood.
