# Deployment and rollback — release blocked

This is an evolving runbook, not approval to deploy. No production operation, main merge or rollout has been performed. The full V2 architecture and acceptance matrix remain incomplete.

## Preconditions

1. Finish integrated P0/P1/P2 behavior, full security audit and all required acceptance scenarios. Resolve every critical/high issue. Confirm actual provider identities, structured output, privacy, templates and consent.
2. Resolve the GitHub Actions account payment/spending blocker and obtain passing hosted CI for the exact candidate commit. Local fixture success does not replace that gate.
3. Supply approved staging Meta credentials and a controlled pilot; paid model comparisons additionally require an explicit spending cap. Unknown costs remain unknown.
4. Provision distinct migration and restricted runtime roles. Verify NOSUPERUSER/NOBYPASSRLS, table ownership, tenant policies, pooling, routing and sweeper bootstrap. Current disposable tests use the local development superuser and do not establish production RLS.
5. Inspect production-shaped migration data, row counts, foreign keys and index-build lock cost on an isolated clone. Preserve confirmed-only overlap exclusion and nonblocking pending semantics. Review index `messages_stranded_send_recovery_idx` before deployment; its migration uses a normal index build and therefore needs a table-size/lock-window decision.
6. Implement tenant-pinned one-architecture ownership, readiness, stop-new-claims, drain and reconciliation controls before any V2 activation. These controls do not yet exist as an accepted deployment interface; no invented flag or script below substitutes for them.
7. Verify backups/restoration, application compatibility, secret delivery/encryption, retention and erasure, monitoring and rollback using the exact release images. Obtain explicit production release approval only after concrete candidate evidence is reviewable.

## Supported local validation commands

The repository pins pnpm 11.16.0, requires Node >=24 and uses Node 24 in CI/container builds. Use a disposable database whose name ends in `_test`, isolated Redis and synthetic test environment. Never point integration/chaos commands at production.

```text
pnpm install --frozen-lockfile
pnpm db:generate
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm db:deploy
pnpm --filter @clinic/database --filter @clinic/api test:integration
pnpm --filter @clinic/api test:e2e
pnpm build
pnpm audit --prod --audit-level high
node --test infra/scripts/p3/*.test.mjs
docker compose --env-file .env.example -f infra/docker/compose.yaml config --quiet
docker build --file infra/deployment/api.Dockerfile --tag <candidate-api> .
docker build --target migration --file infra/deployment/api.Dockerfile --tag <candidate-migration> .
docker build --file infra/deployment/admin.Dockerfile --tag <candidate-admin> .
```

Use the existing `.github/workflows/ci.yml` for production Compose/Nginx validation, non-root migration-container execution, container readiness and full admin multi-browser commands. Replace image placeholders with reviewed local tags; do not execute a production rollout from a placeholder. Browser artifacts and Node caches are not acceptance evidence without actual test results. In this workspace the original untracked `SYSTEM_ARCHITECTURE_AUDIT.md` still fails whole-directory formatting; tracked source passes and the unrelated file is preserved.

## Migration and release sequence

Validate all additive migrations on a fresh disposable database and an approved isolated production-shaped clone. The baseline has 61 inherited migrations; current recovery adds `20261124200000_stranded_outbound_recovery` as an index-only expansion. No production migration has been applied. Use the migration image with migration credentials and retain its logs; run API/worker with restricted runtime credentials, not the migration role. Review rolling old/new job compatibility before starting new workers. Apply approved configuration/operational-copy prerequisites and verify readiness before enabling any tenant.

An initial explicitly approved pilot must meet measured gates before 10%, then 50%, then 100% cohorts. Each progression requires release approval and evidence for the exact candidate. No automatic advancement based on the synthetic evaluation or offline promotion advice.

## Stop, drain and reconcile

On a confirmed invariant violation, stop new automated work through the accepted tenant/worker controls and expose unresolved work to the owner. Preserve persisted webhook events, inputs, claims, obligations, action results, messages and receipts. Drain or expire leases safely and reconcile committed actions before allowing another processing architecture to own the lane. Verify receipt callbacks continue to ingest while processing is stopped.

For uncertain sends, retain UNCERTAIN and correlation IDs. Never reset SENDING/UNCERTAIN to NOT_STARTED as a bulk recovery operation and never replay provider calls without definitive non-acceptance. The new recovery scanner classifies abandoned sends without sending them. A late receipt can reconcile the original attempt; delivered/read state must not regress.

## Rollback

Use a reviewed compatible prior application image only after stop/drain/reconciliation and compatibility checks. Keep additive tables, tombstones, aliases, constraints, indexes and pending records. Do not drop migrations, erase obligations, reconstruct deleted memory, retire clinic paths or switch a tenant to V1 while V2 can still mutate/send. A Git flag change alone is not a safe drain protocol. Production rollback and emergency-stop execution remain unverified release gates.

## Monitoring evidence required

Track durable ingress ACK, oldest unprojected/unclaimed/queued age, lease churn, per-turn coverage and explicit outcomes, configured recovery readiness, verifier rejection/outage, provider acceptance versus delivery, uncertain attempts, owner takeover, template/window blocks, calendar conflicts, tenant/erasure violations and actual metered cost. Record inclusive customer latency and all failure denominators. Do not infer end-to-end SLOs from a readiness probe, unit suite or provider HTTP acceptance alone.

## Receipt checkpoint migration

The current worktree adds `20261124213000_unmatched_receipt_recovery`, an index-only expansion for stale unmatched receipt paging. It is migration 63 and has been applied only to the new disposable `portfolio_receipt_recovery_test` database. Review normal index-build locking on a production-shaped clone. This source is newer than the previously built API/migration images; those images do not certify or contain this checkpoint. Full validation and release approval remain required.

## Current V2 development source (not approved for activation)

Two further additive migrations create persisted runtime/admission ownership and relational turn/envelope/obligation links. They are applied only to `portfolio_receipt_recovery_test` (65 migrations total). Existing tenants are not switched by migration; no public activation operation is accepted yet. Do not insert production V2 routing pins manually. Drain/cutover validation and restricted runtime roles remain incomplete, as do typed actions, full memory lifecycle and owner obligation controls. The earlier container images predate this source and do not certify it. Rebuild and test exact candidate images, migration locks and rollback before requesting deployment approval.
