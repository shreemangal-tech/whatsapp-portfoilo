# Pilot acceptance suite

Run the complete automated release suite against an isolated migrated PostgreSQL database:

```text
DATABASE_URL=<isolated-test-database> pnpm test:pilot
```

The command runs unit/contract tests, all persistence and domain integration tests, and HTTP/admin E2E checks. Database-heavy integration files are serialized so cleanup and tenant assertions remain deterministic.

## Automated acceptance coverage

| Pilot capability                                                      | Automated evidence                                                                                                                               |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Owner authentication, refresh/session controls, RBAC                  | `auth.integration-spec.ts`, `tenancy.integration-spec.ts`                                                                                        |
| Clinic profile, hours, doctors, services, schedules                   | `clinic-settings.integration-spec.ts`, `catalog.integration-spec.ts`, `schedules.integration-spec.ts`, `settings-onboarding.integration-spec.ts` |
| Real availability, timezone, leave/exceptions                         | `availability.integration-spec.ts`, database schema tests                                                                                        |
| Concurrent final confirmation cannot double-book                      | `appointment-concurrency.integration-spec.ts`, `booking-flow.integration-spec.ts`                                                                |
| Admin create/reschedule/cancel lifecycle                              | `appointments.integration-spec.ts`                                                                                                               |
| Signed webhook, deduplication, persistence, async staging             | `webhook.integration-spec.ts`                                                                                                                    |
| Booking, stale-slot recovery, reschedule, cancel, information menu    | `booking-flow.integration-spec.ts`                                                                                                               |
| HUMAN takeover, bot silence, staff reply, resume, tenant isolation    | `conversation-handoff.integration-spec.ts`, automation unit tests                                                                                |
| Provider message send/status and centralized window policy            | `outbound-message.integration-spec.ts`, provider/policy unit tests                                                                               |
| Durable reminder reconciliation, cancellation/reschedule invalidation | `reminder-engine.integration-spec.ts`                                                                                                            |
| Approved templates, synchronization, test-message path                | `message-template.integration-spec.ts`, `settings-onboarding.integration-spec.ts`                                                                |
| Analytics and failure visibility/recovery                             | `analytics.integration-spec.ts`, `operations.integration-spec.ts`                                                                                |
| Readiness, request correlation, security headers, metrics             | `health.e2e-spec.ts`, observability unit tests                                                                                                   |
| Migrations and tenant-owned schema constraints                        | database integration/schema tests and `pnpm --filter @clinic/database db:status`                                                                 |
| Portal fragment parsing, history removal, and mobile link form        | `portal-runtime.spec.ts`, `patient-portal.spec.tsx`; physical Android/iPhone preservation remains the live check                                 |
| Portal CSP, no-store/noindex, and reverse-proxy log safety            | `security-headers.spec.ts`, portal API integration suites, `production-proxy.spec.ts`, and `nginx -t`                                            |
| Token queue isolation and simultaneous capacity allocation            | `token-queue.integration-spec.ts`, `token-queue-api.integration-spec.ts`, and `whatsapp-concurrency-load.integration-spec.ts`                    |

## Browser acceptance

Using a sanitized pilot tenant and production builds, verify desktop and narrow mobile layouts for login, dashboard, appointments, inbox, doctors, services, and settings. Confirm each data screen uses API-backed loading/empty/error behavior, mutations show submitting/success/error feedback, and navigation has no horizontal page overflow. Do not enter real provider credentials into a local or shared QA environment.

## Live-only Meta acceptance

The following cannot be honestly automated without the pilot clinic's Meta assets and approvals:

1. Connect the assigned WABA and business phone using secrets supplied through the deployment secret manager.
2. Configure the stable HTTPS callback and complete subscription verification.
3. Subscribe required message fields and verify signed inbound delivery.
4. Synchronize approved templates and send the connection test to a consented test recipient.
5. Complete fixed-time and token-session booking, reschedule, cancellation, handoff/manual reply, delivery/read receipt, secure portal link, and out-of-window reminder on real WhatsApp.
6. Open the exact portal link from Android WhatsApp and iPhone WhatsApp and verify fragment preservation/removal using the procedure in `patient-portal-token-queue.md`.
7. Record provider message IDs and secret-free evidence, then remove test appointments/messages according to policy.

Failure of a live check is a pilot release blocker. Missing credentials are never represented as a successful connection.
