# Production deployment

## Topology

Deploy four independently controlled process types from immutable artifacts:

- `admin`: hosted Next.js standalone server;
- `api`: NestJS HTTP/webhook process with `QUEUE_WORKERS_ENABLED=false`;
- `worker`: the same API image running `dist/worker.js` with `QUEUE_WORKERS_ENABLED=true`;
- `migrate`: one-shot migration command executed before application rollout.

Use managed PostgreSQL and managed Redis in the same private region/network. Place the public admin and API behind HTTPS with stable domains; only the API webhook path must be reachable by Meta. Terminate TLS at a trusted proxy and set `TRUST_PROXY_HOPS` to the exact hop count.

The API environment must include `META_EMBEDDED_SIGNUP_CONFIG_ID` and `META_EMBEDDED_SIGNUP_REDIRECT_URI` alongside the existing Meta app settings. The redirect value is an operational assertion for the exact HTTPS URI registered under Facebook Login for Business; the API verifies it is configured before issuing a signup session, but does not append it to the JavaScript SDK code-exchange request. These are API-only runtime values; do not add the app secret or token-exchange configuration to the admin image. The production Compose file requires both Embedded Signup values and does not contain operational defaults.

Patient portal deployment also requires the exact HTTPS `PATIENT_PORTAL_BASE_URL`, a separate `WHATSAPP_INTERACTION_SIGNING_SECRET`, a base64url-encoded 32-byte `PORTAL_OTP_PEPPER`, and the approved authentication-template name in `PORTAL_OTP_TEMPLATE_NAME`. Set `PORTAL_OTP_TEMPLATE_LANGUAGE` when the approved template does not use `en_US`. Inject all of these from the deployment secret manager or release configuration; never commit their live values.

When `ENFORCE_HTTPS=true`, the internal Compose readiness probe sends `X-Forwarded-Proto: https`. Express trusts that header only through the explicitly configured proxy-hop count, so direct untrusted HTTP remains rejected while the local container probe can verify `/health/ready`.

The Dockerfiles and an environment-only reference composition are under `infra/deployment`. The composition deliberately does not create production databases or embed secrets.

## Release sequence

1. Produce a release ID from the source revision and pass CI, including `pnpm test:pilot` and both container builds.
2. Confirm PostgreSQL backup/PITR health and a recent restore drill.
3. Build/tag/sign the API and admin images. Scan them and push to the private registry.
4. Run the migration image once with workers disabled: `docker compose --env-file <secret-env> -f infra/deployment/compose.production.yaml --profile migration run --rm migrate`.
5. Deploy the API with one instance and workers disabled. Verify `/health/live`, `/health/ready`, security headers, and the protected `/metrics` scrape.
6. Deploy one worker instance. Confirm queue connections and no repeated failed-job growth.
7. Deploy the admin artifact built with the public `/api/v1` URL and smoke-test authentication plus all seven destinations.
8. Verify the stable webhook subscription, one consented inbound test, one approved-template test, logs/metrics, and alerts.
9. Complete a controlled real flow: inbound text, bot reply, Inbox visibility, booking completion, appointment visibility, and token-number presentation for a token clinic.
10. Record Git SHA; API, worker, and admin image tags; migration result; API readiness; worker/Redis/PostgreSQL health; Nginx validation; Meta callback, inbound, outbound, booking, and token evidence; operators; and the go/no-go decision. CI evidence must be recorded separately and must not be represented as production verification.

Scale API and worker independently. Do not enable queue workers in the API deployment, and do not expose the worker over HTTP.

## Required platform controls

- secret-manager injection with no secrets in image layers or deployment logs;
- non-root containers, read-only root filesystem where supported, and outbound access only to PostgreSQL, Redis, Meta, Sentry, and required DNS/TLS endpoints;
- managed database backups/PITR, encryption, least-privilege application role, and restricted operator role;
- managed Redis authentication/TLS, persistence appropriate to BullMQ, and eviction disabled for queue keys;
- centralized structured-log retention, metrics scraping, error reporting, and alert routing;
- rolling deployment with readiness gating and a previous immutable image retained for application rollback.

Use [migration procedure](./migrations.md), [release runbook](../runbooks/release.md), [incident response](../runbooks/incident-response.md), and [backup/restore](../operations/backup-restore.md) together.
