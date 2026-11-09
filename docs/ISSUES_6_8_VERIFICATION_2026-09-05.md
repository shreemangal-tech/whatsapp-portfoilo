# Issues 6–8 repair and verification

Date: 2026-09-05. Baseline: `21f35252a3d001842e1a0edbd5d637627d07017a`
(`origin/agent/issue5-api-lint-20260905`). Repair branch: `codex/issues-6-8-audit`.

## Confirmed failure

The attached repository audit identified a failed integration stage but did not
have its raw log. The decoded log for [CI run 33970049641, job 101316829587](https://github.com/shreemangal-tech/clinic-whatsapp-receptionist/actions/runs/33970049641/job/101316829587)
identifies the actual failure:

- File: `apps/api/test/whatsapp-concurrency-load.integration-spec.ts`.
- Test: `acknowledges 25 simultaneous patients quickly and processes every reply independently`.
- Error: `read ECONNRESET`.
- API result: 158 passed, one failed. Database package: four passed.
- Subsequent requests logged foreign-key failures after fixture cleanup removed
  their WhatsApp connection and clinic.

This was a concurrent HTTP test lifecycle race. The test initialized Nest without
starting a persistent listener. Supertest starts a temporary listener when given
an unbound server, then closes that listener when its owning request finishes.
Concurrent sibling requests can still be using it. `Promise.all` also rejects
before the remaining requests settle, allowing destructive fixture cleanup to
race with those requests and workers. The service-first migrations were not the
source of this failure.

## Repair

- Bind Nest to an ephemeral loopback port for the entire load test.
- Wait for every request to settle before propagating a request failure; bound
  each request with a 10-second deadline.
- Stop the application and workers before deleting fixtures, using a separate
  database client after application shutdown.
- Guard cleanup against incomplete setup so an undefined clinic filter cannot
  become an unscoped deletion.
- Require a `_test` database and use database 14 on the configured Redis host
  (`LOAD_TEST_REDIS_URL`, then `REDIS_URL`, then the local development default).
  Redis database 14 must be disposable and exclusive to this test run.
- Keep the original 25-patient assertions, zero failed webhooks, persisted sent
  replies, provider-call counts, 2-second p95 and 6-second total acknowledgement
  thresholds. No retry hides an HTTP failure.

Production behavior, schema, migrations, API/OpenAPI contracts and architecture
are unchanged; no ADR deviation is necessary.

## Verification

All tests used disposable databases and synthetic provider adapters. No real
WhatsApp messages were sent.

| Check                                                | Result                                                                                                        |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Frozen dependency installation and Prisma generation | Pass                                                                                                          |
| Formatting, lint, typecheck                          | Pass across the workspace; API rechecked after the repair                                                     |
| Unit tests                                           | 251 passed: API 102, admin 78, contracts 47, database 16, config 7, UI 1                                      |
| Full integration                                     | 159 API and four database tests passed on Windows and Linux/Node 24                                           |
| Repeated Linux load test                             | Five consecutive passes, 125 patients total                                                                   |
| E2E scripts                                          | Six API health/security checks and 78 admin component/view checks passed; six API checks also passed on Linux |
| Production application builds                        | Pass for all six packages                                                                                     |
| Production dependency audit                          | No known vulnerabilities reported                                                                             |
| Development and production Compose configuration     | Pass with synthetic CI environment values                                                                     |
| API/worker, migration and admin images               | All built successfully                                                                                        |
| Migration image                                      | Ran as UID 100 and applied all 19 migrations to a fresh database                                              |
| Production API image                                 | `/health/ready` returned `status: ok` with PostgreSQL and Redis                                               |
| Upgrade from previous schema                         | First 17 migrations, populated legacy fixtures, then both service-first migrations applied successfully       |

The upgrade exercise verified preservation of different effective doctor fees,
zero-price services, incomplete unassigned services, legacy `CUSTOM` schedule
mode, new-doctor `INHERIT_CLINIC` defaults, and every stored appointment column.

The first Linux run through Docker Desktop host forwarding had two PostgreSQL
connection-establishment timeouts in the 50-claim appointment test. Repeating the
full suite on a direct container network passed all 159 tests, including the
50-claim and competing-reschedule checks. No timeout, conflict assertion or
production booking rule was weakened to accommodate the forwarding issue.

## Issues 7 and 8 and acceptance limits

No independent Issue 7 or Issue 8 product defect was confirmed by the remaining
checks. They remain unassigned rather than inventing fixes for speculative
schema problems. The confirmed Issue 6 failure is repaired and locally verified.

The repair has not been pushed, merged, deployed or run by GitHub Actions on a
new repair commit. Local Linux container verification is not a claim of green
remote CI. The E2E package scripts are API health/security and admin view tests,
not a fresh interactive browser acceptance run. Live clinic Meta acceptance
still requires the real account, phone, templates and external sender.

The original workspace and its pre-existing `apps/admin/next-env.d.ts` change
were preserved. The repair is in the separate `D:/Project/clinic-issues-6-8`
checkout. Passing checks reduces risk; it does not establish that all possible
bugs are absent.
