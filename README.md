# Clinic WhatsApp Receptionist

A production-oriented, multi-tenant clinic appointment and messaging operations platform. V1 is deterministic: PostgreSQL owns business state, Redis and BullMQ provide durable asynchronous work, and WhatsApp provider behavior stays behind an adapter.

## Workspace

```text
apps/api              NestJS REST API and worker composition root
apps/admin            Next.js clinic operations application
packages/contracts    Runtime-validated shared API contracts
packages/config       Shared configuration helpers
packages/ui           Shared presentation primitives
packages/test-fixtures Sanitized test-only fixtures
infra/docker          Local PostgreSQL and Redis
docs                  Architecture, API, operational, and implementation records
```

## Prerequisites

- Node.js 24 or later
- pnpm 11
- Docker with Docker Compose (for PostgreSQL and Redis)

## Local setup

1. Copy `.env.example` to `.env` and replace local-only placeholders.
2. Install dependencies: `pnpm install --frozen-lockfile`.
3. Start infrastructure: `pnpm infra:up`.
4. Apply committed migrations: `pnpm db:deploy`.
5. Start the API and admin app: `pnpm dev`.

The admin app defaults to `http://localhost:3000`. The API defaults to `http://localhost:3001`, exposes liveness at `/health/live`, PostgreSQL/Redis readiness at `/health/ready`, Prometheus telemetry at `/metrics`, and OpenAPI documentation at `/api/docs`.

Stop local infrastructure with `pnpm infra:down`. Named volumes retain local data; removing volumes is intentionally not part of this command.

## Quality commands

```text
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm --filter @clinic/api test:e2e
pnpm test:pilot
pnpm build
```

Prisma schema changes are made in `packages/database/prisma/schema.prisma` and delivered through committed forward migrations. Use `pnpm db:migrate` only for local migration development; deployments use `pnpm db:deploy`. Destructive production schema pushes are not part of the workflow.

## Security and data boundaries

- Never commit `.env` or credentials.
- Never add production behavior that depends on fixtures or seed data.
- Clinic-owned queries must be scoped using authenticated membership, never a client-supplied clinic ID.
- V1 stores appointment and operational communication data, not diagnoses, prescriptions, medical histories, or clinical notes.

See [MASTER_DEVELOPMENT_PLAN.md](./MASTER_DEVELOPMENT_PLAN.md) and [docs/IMPLEMENTATION_STATUS.md](./docs/IMPLEMENTATION_STATUS.md) for scope and progress.

The customer-ready description of every implemented role, module, doctor mode, WhatsApp journey, staff workflow, and acceptance step is in [CUSTOMER_PRODUCT_FLOW.md](./CUSTOMER_PRODUCT_FLOW.md).

Operational guidance is in [observability](./docs/operations/observability.md), [queue recovery](./docs/operations/queue-recovery.md), [backup/restore](./docs/operations/backup-restore.md), and [security hardening](./docs/security/hardening.md).

Production artifacts and release sequencing are documented in [production deployment](./docs/deployment/production.md). The API and queue worker share one image but run as independent process types; Meta setup and pilot acceptance remain explicit, credential-backed operational steps.

For a complete simple-English repository map, file guide, runtime flow, environment reference, and step-by-step hosting procedure, see [Project Structure and Hosting Guide](./docs/PROJECT_STRUCTURE_AND_HOSTING_GUIDE.md).
