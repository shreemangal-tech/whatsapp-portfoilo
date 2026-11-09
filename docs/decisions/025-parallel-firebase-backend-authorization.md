# ADR 025 — Fresh Firebase backend alongside PostgreSQL

Status: Accepted for implementation following the user's explicit request,
2026-10-13.

The user now requests the full fresh Firebase backend and fixes, preserving the
existing PostgreSQL backend. This supersedes the prior S01-only development
scope and managed-SQL recommendation as the active implementation objective.

Build a modular Firebase Functions backend with Firestore/Auth, durable
Tasks/outbox and Scheduler adapters. Keep NestJS/Prisma/PostgreSQL/Redis/BullMQ,
schema and data for comparison/rollback. Share tested pure domain/permission
rules instead of maintaining divergent copies. No dual live writers.

Local code/setup and emulator verification are authorized. Paid cloud resources,
production replacement, DNS and live Meta callbacks still require approval and
the applicable concurrency/security/parity evidence. Contention failures must
be fixed, not hidden by test-only serialization. The full goal remains incomplete
until all modules/contracts and required verification have been implemented.
