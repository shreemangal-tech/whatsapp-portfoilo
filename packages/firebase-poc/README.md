# Isolated Firebase S01 spike

This private package is not imported by production apps. It refuses missing or
non-loopback emulators and any project other than `demo-clinic-firebase-poc`.
Fixtures contain synthetic identifiers only. No ADC, deployment script, Meta
credentials, real message sends or billing resources are used.

Requires Node compatible with the workspace, locked pnpm and Java 21 on PATH.

```powershell
pnpm install --frozen-lockfile
pnpm --filter @clinic/firestore build
pnpm --filter @clinic/firebase-poc lint
pnpm --filter @clinic/firebase-poc typecheck
pnpm --filter @clinic/firebase-poc build
pnpm --filter @clinic/firebase-poc test
pnpm --filter @clinic/firebase-poc emulators:test
```

`emulators:test` starts/stops Auth+Firestore and sets their environment for tests.
For an existing emulator process, set FIRESTORE_EMULATOR_HOST=127.0.0.1:8180 and
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9199 before `test:integration`.
Never set those variables in a production process: Auth emulator tokens are
unsigned. The module's Principal interface is internal; public adapters must call
the tested token verifier before domain services, never accept a client UID.

The prototype is deliberately narrower than legacy product APIs: bounded
minute-aligned single-day occupancy, reduced permission fields, inbound-only
mock envelope, fake task identity verifier/provider, intent replay without OTP.
Production integration requires full retained contract/role/domain parity.
Tests submit real 100-way concurrent emulator requests. They do not serialize
them with an in-memory lock or silently skip contention failures. All concurrent
requests are drained before fixture reset. See the executed results, limitations
and unresolved acceptance in docs/firebase/FIREBASE_POC_TEST_RESULTS.md.

Raw logs remain ignored; commit only sanitized observed totals and failure IDs.
