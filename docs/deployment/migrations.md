# Production migration procedure

Prisma migrations under `packages/database/prisma/migrations` are the only production schema mechanism. Never use `prisma db push` against a deployed environment.

Before release, review generated SQL for locks/destructive operations, run it on a production-like restored database, verify application compatibility, and confirm backup/PITR health. Large backfills must be a separate controlled job; use expand/migrate/contract releases for incompatible changes.

Run once from the exact release artifact:

```text
pnpm db:deploy
pnpm --filter @clinic/database db:status
```

Do not start the new worker until the migration command succeeds and status reports all committed migrations applied. If migration fails, stop rollout, preserve logs without credentials/data, diagnose against an isolated restore, and apply a new forward migration. Do not edit an already-applied migration or manually mark it successful without database-owner review.

Application rollback means returning to a previously compatible image. Database rollback is restore/forward-fix only and requires the disaster-recovery procedure; never improvise destructive reverse SQL on live clinic data.
