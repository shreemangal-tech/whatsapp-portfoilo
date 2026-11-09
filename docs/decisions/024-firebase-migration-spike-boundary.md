# ADR 024 — Isolated Firebase S00/S01 evaluation

Status: Accepted for local experiment only, 2026-10-13.

The user explicitly authorized additive Firebase migration audit/proof-of-concept
work on `feature/firebase-native-migration`. The existing PostgreSQL, Redis,
BullMQ and NestJS invariants remain production requirements.

Add an emulator-only private package and disposable copy of Admin for Classic
Hosting static-export verification. Preserve legacy code, schemas, controllers,
provider settings and data. Spike error codes/schema are explicitly local and do
not replace API contracts. Backend business writes continue through server-side
transactions; no browser authoritative Firestore writes.

The architecture gate remains closed until adversarial concurrency, identity,
tenancy, task uncertainty and portal parity have repeatable evidence and reviewed
signoff. No paid cloud deployment, full database rewrite or production cutover
is authorized by successful compilation or local tests. See
[S01 decision](../firebase/S01_ARCHITECTURE_DECISION.md).
