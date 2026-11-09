# Local verification — 2026-10-23

The PostgreSQL backend and database are preserved. This package audits the
existing automated suites, repairs a real Firebase webhook batching regression,
updates vulnerable dependencies, and makes the browser/Hosting test environments
explicit. All final local confirmation runs have finished.

## Results

| Check                             | Observed result                                                                                                   |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Workspace unit tests              | 598 cases; all 17 Turbo tasks pass, forced execution                                                              |
| Workspace lint                    | 20/20 tasks pass; final affected Firestore/Functions lint also passes                                             |
| Workspace typecheck               | 24/24 tasks pass; final affected Firestore/Functions checks also pass                                             |
| Workspace build                   | 12/12 tasks pass; final affected Functions bundle also passes                                                     |
| Full native integration audit     | 842/843 pass across 51 files before the batching repair; the single failure is described below                    |
| Fresh native repair regression    | 115/115 pass across 8 files, including the repaired original case and 7 new conditional-commit checks; 318.62s    |
| PostgreSQL database integration   | 13/13 pass on disposable persistence                                                                              |
| PostgreSQL API integration        | 239/239 pass across 35 files; final Node24 run 244.34s                                                            |
| PostgreSQL API E2E                | 6/6 pass with disposable Redis; final Node24 run 9.81s                                                            |
| Fresh SQL migrations              | All 32 apply successfully to the disposable `_test` database                                                      |
| Admin browser command             | Pass: Chromium 104 cases, plus 15 Edge/Firefox/WebKit cases; one optional baseline-capture test is skipped        |
| WebKit restore repetition         | 12/12 pass with one browser worker                                                                                |
| Firebase static Hosting           | Production static export plus all 24 Chromium Hosting/browser checks pass; headers/assets are checked over HTTP   |
| Original Firebase POC integration | 28/28 pass with the rebuilt shared adapter; 190.06s                                                               |
| Exported Functions runtime        | Pass, exported HTTP/trigger journeys with Node24 confirmed by the emulator; live providers disabled               |
| Retained API parity               | 6/6 guards pass; 153 shared retained routes, 167 native operations, no missing routes or success-code differences |
| OpenAPI integrity                 | 167 unique operation IDs; all 241 local references resolve                                                        |
| Formatting                        | Repository-wide check passes; index formatting preserves the parsed JSON exactly                                  |
| Frozen dependency install         | Pass, offline, with lifecycle scripts disabled                                                                    |
| Production dependency audit       | Zero reported vulnerabilities at every severity                                                                   |
| Full development dependency audit | One remaining high-severity `braces` advisory; see below                                                          |

The 843-case complete native audit is not retroactively reported as green. After
the repair, all 115 cases in the affected historical delivery, raw webhook,
processing, permanent removal, retention, metrics, rejected-transaction and new
budget suites pass. A second complete native-suite run was not performed; other
modules retain their complete-audit results. No assertion, server concurrency
level or test timeout was weakened to obtain these results.

## Repairs

### Atomic webhook batching

Permanent-removal safeguards added tombstone/contact reads to signed webhook
intake. The original maximum 100-delivery/25-clinic case exceeded the shared
adapter's conservative 450-operation application budget. ADR084 keeps the default
at 450 and explicitly permits up to 1,250 operations only for the bounded intake
call. All observed versions, absent-document conditions, tenant/recipient checks
and one atomic receipt commit remain intact. Raw-envelope, event and phone limits
are unchanged. No receipt batch is split into partial commits.

The repaired maximum test also corrupts the final recipient and verifies that no
earlier receipt or connection-health change commits; a valid replay enqueues
nothing twice. Seven new real-Firestore checks prove the default limit, an exact
1,250-document commit, read/replacement-write ceilings, existing/absent dependency
races, rollback and invalid-budget rejection. See
[ADR084](../decisions/084-bounded-webhook-commit-budget.md).

### Dependencies

Next.js and its ESLint configuration move from 16.3.8 to 16.4.1, and Vitest moves
from 4.1.10 to 4.1.12. Pinned transitive fixes cover URI/YAML parsing, uploads,
tracing, gRPC, UUIDs, FTP, copying, brace expansion and Vite. The production audit
initially reported six advisories, including two critical Next.js advisories;
after repair it reports zero. The development audit falls from 23 additional
advisories to one.

`braces` remains a development-only dependency through Firebase CLI file watching
and Next ESLint globbing. The registry advertises a patched range beginning at
3.0.4, but that release is not published; installation refuses it, and the
[reviewed advisory](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm)
lists no patched version. The warning is retained, without an audit exception or
an invented package version. Production dependency auditing remains clean.

Relevant upstream Next.js advisories:
[image optimization](https://github.com/vercel/next.js/security/advisories/GHSA-2464-fhr4-w9xw),
[cache serialization](https://github.com/vercel/next.js/security/advisories/GHSA-673q-mjm6-r5xr).

### Browser and CI setup

The regular dev-server browser suite had also collected the static Hosting
header test. It now excludes that environment-specific file; the dedicated
Firebase config explicitly includes it. `test:e2e:firebase` and a separate
Hosting CI job retain its coverage. The PostgreSQL CI job selects its two actual
persistence suites; Firebase suites keep their own isolated emulator job. The
expanded emulator job receives a 60-minute job budget. Workflow YAML parses
locally; no remote CI execution, push or deployment was performed.

The existing Windows Playwright Firefox cache fails before page creation with a
side-by-side `mozglue` assembly error, including after reinstalling that location.
A separate clean official browser cache works. Final browser verification uses
that cache and passes all four engines. A parallel WebKit restore run also
stalled; its 12-case isolated repetition and the complete final command pass
with one worker. The config now bounds browser workers to one, leaving actual
100-way backend contention tests unchanged.

The initial heavily concurrent workspace unit attempt had six Admin timing
failures; the complete controlled 598-case unit run passes. An initial native
token stress attempt timed out; the complete audit subsequently passes the same
100-client assertion in 160.17s, without increasing its timeout. The separate
aborted trial runs are not counted as successful full runs.

## Environment and reproduction

Final verification uses Node 24.21.0, pnpm 11.16.0 and Java 21. The machine's
default Node 26 installation is unchanged. Prefix the installed Node24 runtime
and Java21 directories on `PATH` before running the commands below.

For a controlled workspace unit run on Windows:

```powershell
node node_modules/turbo/bin/turbo run test --force --concurrency=1 -- --maxWorkers=1
pnpm lint
pnpm typecheck
pnpm build
pnpm format:check
pnpm firebase:parity:test
```

For browser verification using an isolated official cache:

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $env:TEMP 'clinic-verification-browsers-20261023'
pnpm --filter @clinic/admin exec playwright install chromium firefox webkit
pnpm --filter @clinic/admin test:e2e
```

For the full native audit or the final affected regression, start only Auth and
Firestore under `demo-clinic-firebase-backend` with
`apps/firebase-functions/firebase.json`; run the native Vitest integration
config. The final affected file set is:

```text
test/conditional-commit.integration.ts
test/outbound.integration.ts
test/whatsapp-webhook.integration.ts
test/webhook-processing.integration.ts
test/permanent-deletion.integration.ts
test/payload-retention.integration.ts
test/transaction-rejection.integration.ts
test/metrics.integration.ts
```

Use `pnpm --filter @clinic/firebase-poc emulators:test` separately for the POC.
Use `node apps/firebase-functions/scripts/runtime-smoke-runner.mjs` only after
source edits/builds are finished; do not edit Functions while its watcher runs.
Hosting reproduction is documented in
[Hosting feasibility](FIREBASE_HOSTING_FEASIBILITY.md).

SQL verification uses only the owned Compose project
`clinic-complete-testing-20261023`, database `clinic_firebase_parity_test` on
127.0.0.1:55439, and Redis on 127.0.0.1:56389. That project has been removed.
Firebase projects are demo-only: native ports 8280/9299/5201, POC 8180/9199,
Hosting 5108. No existing clinic database, cloud resource or real recipient is
used. Logs are under the local temporary directory with the
`clinic-complete-` prefix.

## Remaining acceptance

- Actual deployed Firebase indexes, IAM, secrets, timers, costs and contention.
- Real same-site HTTPS browser/API sessions, native frontend commissioning,
  imported-data acceptance and physical-device checks.
- Authorized live Meta/WhatsApp delivery, callbacks, approved templates and email.
- Exact-commit hosted CI and production deployment checks.
- The unpublished upstream development-only `braces` fix.

Browser API fixtures prove UI behavior; exported Functions checks prove backend
HTTP/trigger behavior. They do not establish a deployed frontend/backend
connection or a real provider send. No whole-product completion percentage is
inferred from route or test counts.
