# Project Structure and Hosting Guide

## 1. What this project is

This repository contains a multi-clinic WhatsApp receptionist and appointment
operations system.

It has four main runtime parts:

1. **Admin application** — the website used by the Platform Owner, clinic
   owners, admins, and receptionists.
2. **API** — validates users, protects clinic data, provides dashboard APIs,
   receives Meta webhooks, and applies business rules.
3. **Worker** — processes background WhatsApp messages, reminders, read
   receipts, and durable queue jobs.
4. **Data infrastructure** — PostgreSQL is the source of truth; Redis/BullMQ
   handles background jobs and live-event fan-out.

The product is deterministic. Doctor availability, appointment creation,
rescheduling, cancellation, fees, reminders, and conversation state do not
depend on AI.

## 2. High-level architecture

```mermaid
flowchart LR
  staff["Clinic staff browser"] --> admin["Next.js admin"]
  admin -->|"HTTPS REST and SSE"| api["NestJS API"]
  patient["Patient WhatsApp"] --> meta["Meta WhatsApp Cloud API"]
  meta -->|"Signed webhook"| api
  api --> postgres["PostgreSQL"]
  api --> redis["Redis / BullMQ"]
  redis --> worker["Background worker"]
  worker --> postgres
  worker --> meta
  api --> monitoring["Logs, metrics, error reporting"]
  worker --> monitoring
```

### Who manages what

| Person or system | Responsibility                                                                          |
| ---------------- | --------------------------------------------------------------------------------------- |
| Platform Owner   | Creates and manages clinics and their first owner account.                              |
| Clinic Owner     | Configures clinic details, doctors, services, schedules, team, reminders, and WhatsApp. |
| Clinic Admin     | Performs permitted clinic administration.                                               |
| Receptionist     | Uses appointments and Inbox; should not manage platform secrets.                        |
| Meta             | Receives/sends WhatsApp traffic and posts signed webhook events.                        |
| PostgreSQL       | Stores the authoritative clinic, appointment, patient, and message state.               |
| Redis/BullMQ     | Runs asynchronous jobs; it is not the business source of truth.                         |

## 3. Repository structure

```text
New folder/
|-- apps/
|   |-- admin/                 Next.js staff website
|   `-- api/                   NestJS API and worker
|-- packages/
|   |-- config/                Shared configuration helpers
|   |-- contracts/             Shared Zod/API contracts
|   |-- database/              Prisma schema, migrations, generated client
|   |-- test-fixtures/         Sanitized test-only examples
|   `-- ui/                    Shared UI exports
|-- infra/
|   |-- docker/                Local PostgreSQL and Redis
|   |-- deployment/            Production Dockerfiles and reference Compose
|   `-- scripts/               Local WhatsApp tunnel helper
|-- docs/                      Architecture, operations, deployment, and runbooks
|-- .github/                   Continuous-integration workflow configuration
|-- .env.example               Complete local environment-variable template
|-- AGENTS.md                  Engineering and safety rules for coding agents
|-- MASTER_DEVELOPMENT_PLAN.md Product scope and architecture plan
|-- CODEX_START_HERE.md        Implementation order and definition of done
|-- README.md                  Short developer setup guide
|-- package.json               Root commands and Node/pnpm requirements
|-- pnpm-workspace.yaml        Monorepo package locations
|-- pnpm-lock.yaml             Exact dependency versions
|-- turbo.json                 Turborepo task relationships and cache rules
|-- tsconfig.base.json         Shared strict TypeScript settings
|-- eslint.config.mjs          Shared lint rules
`-- .prettierrc.json           Shared formatting rules
```

## 4. Root files

| File                         | What it does                                                                       |
| ---------------------------- | ---------------------------------------------------------------------------------- |
| `AGENTS.md`                  | Defines non-negotiable product, tenancy, security, and testing rules.              |
| `MASTER_DEVELOPMENT_PLAN.md` | Describes the product scope, architecture, data model, phases, and work packages.  |
| `CODEX_START_HERE.md`        | Explains the required implementation and verification order.                       |
| `README.md`                  | Gives the shortest local startup and quality-command instructions.                 |
| `package.json`               | Defines root commands such as `dev`, `build`, `test`, `infra:up`, and `db:deploy`. |
| `pnpm-workspace.yaml`        | Tells pnpm which folders are workspace packages.                                   |
| `pnpm-lock.yaml`             | Pins dependency versions. Commit this file; do not edit it manually.               |
| `turbo.json`                 | Coordinates builds, tests, linting, and type checking across packages.             |
| `.env.example`               | Documents all local/runtime environment variables without real secrets.            |
| `.env`                       | Local secrets and configuration. Never commit or share this file.                  |
| `.gitignore`                 | Prevents secrets, dependencies, and generated files from being committed.          |
| `eslint.config.mjs`          | Static code-quality rules.                                                         |
| `.prettierrc.json`           | Automatic formatting rules.                                                        |
| `tsconfig.base.json`         | Shared TypeScript compiler rules.                                                  |

## 5. Admin application: `apps/admin`

This is a Next.js application. It runs on port `3000` locally.

### App entry files

| File                | What it does                                                                |
| ------------------- | --------------------------------------------------------------------------- |
| `app/layout.tsx`    | Root HTML layout and global page metadata.                                  |
| `app/page.tsx`      | Main authenticated workspace and navigation entry.                          |
| `app/globals.css`   | Global styles, layout, forms, buttons, tables, Inbox, and responsive rules. |
| `app/loading.tsx`   | Page-level loading state.                                                   |
| `app/error.tsx`     | Page-level error boundary.                                                  |
| `app/not-found.tsx` | Friendly 404 page.                                                          |

### Main screen components

| File                                    | What it does                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| `components/dashboard-workspace.tsx`    | Clinic dashboard counts and operational summary.                                     |
| `components/appointments-workspace.tsx` | Lists, creates, updates, reschedules, and cancels appointments.                      |
| `components/inbox-workspace.tsx`        | Shared WhatsApp Inbox, assignment, human takeover, manual replies, and live updates. |
| `components/catalog-workspace.tsx`      | Doctor, service, assignment, schedule, break, and exception management.              |
| `components/patients-workspace.tsx`     | Patient search and appointment/conversation history.                                 |
| `components/settings-workspace.tsx`     | Clinic profile, hours, booking rules, reminders, WhatsApp, and team settings.        |
| `components/platform-workspace.tsx`     | Platform Owner clinic and first-owner provisioning.                                  |
| `components/timezone-select.tsx`        | Safe timezone selection.                                                             |

### Admin helper files

| File                         | What it does                                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- |
| `lib/api-client.ts`          | Calls the API, stores the short-lived access token in memory, refreshes sessions, and parses responses. |
| `lib/api-url.ts`             | Converts `NEXT_PUBLIC_API_BASE_URL` into the API origin used by the browser.                            |
| `lib/appointment-view.ts`    | Appointment display transformations.                                                                    |
| `lib/clinic-format.ts`       | Clinic-aware dates, times, money, and text formatting.                                                  |
| `lib/clinic-form-options.ts` | Supported clinic form choices such as countries, currencies, and timezones.                             |
| `lib/reply-window.ts`        | Calculates WhatsApp's customer-service reply-window presentation.                                       |
| `lib/security-headers.ts`    | Builds the admin Content Security Policy and browser security headers.                                  |
| `next.config.ts`             | Enables standalone production output, security headers, and shared package transpilation.               |
| `package.json`               | Admin commands and dependencies.                                                                        |

Files ending in `.spec.ts` test their matching helper. For example,
`api-url.spec.ts` tests `api-url.ts`.

## 6. API and worker: `apps/api`

The API is a NestJS modular monolith. It runs on port `3001` locally.

### Composition and startup

| File                | What it does                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------- |
| `src/main.ts`       | Starts the HTTP API, Swagger/OpenAPI, raw webhook body support, and graceful shutdown.        |
| `src/worker.ts`     | Starts the background-worker application without opening an HTTP port.                        |
| `src/app.module.ts` | Connects all NestJS modules, configuration, logging, database, rate limiting, and queues.     |
| `src/app.setup.ts`  | Configures API prefix, validation, CORS, cookies, HTTPS/proxy behavior, and security headers. |

### Standard module file pattern

Most backend features follow the same pattern:

| Pattern           | Meaning                                                        |
| ----------------- | -------------------------------------------------------------- |
| `*.module.ts`     | Connects a feature's controllers, services, and dependencies.  |
| `*.controller.ts` | Defines HTTP routes. Controllers should remain thin.           |
| `*.service.ts`    | Contains business logic and clinic-scoped database operations. |
| `dto/*.dto.ts`    | Validates incoming request data.                               |
| `*.errors.ts`     | Defines stable domain/API errors.                              |
| `*.spec.ts`       | Unit tests.                                                    |

### Business modules

| Folder           | Responsibility                                                                                                 |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `analytics/`     | Dashboard totals, trends, recent work, and date-filtered analytics.                                            |
| `appointments/`  | Appointment creation, confirmation, rescheduling, cancellation, status rules, history, and concurrency safety. |
| `audit/`         | Security-sensitive and operational audit records.                                                              |
| `auth/`          | Login, password hashing, access tokens, rotating refresh sessions, logout, and current user.                   |
| `automation/`    | Deterministic WhatsApp menu, booking, appointment-management, and information state machines.                  |
| `availability/`  | Generates real slots from schedules, services, exceptions, lead time, and existing appointments.               |
| `catalog/`       | Shared validation and catalog errors.                                                                          |
| `clinic/`        | Clinic identity, contact information, timezone, currency, opening hours, and booking settings.                 |
| `conversations/` | Inbox conversations, BOT/HUMAN mode, assignment, unread state, and manual staff messages.                      |
| `database/`      | Makes the shared Prisma client available to NestJS modules.                                                    |
| `doctors/`       | Doctor CRUD, activation, booking policy, and service assignments.                                              |
| `health/`        | `/health/live` and `/health/ready` checks.                                                                     |
| `live-events/`   | Redis-backed, clinic-filtered live Inbox events.                                                               |
| `observability/` | Structured logs, redaction, request IDs, metrics, and error reporting.                                         |
| `operations/`    | Owner-visible failures, bounded recovery/replay, and provider-payload retention.                               |
| `patients/`      | Clinic-scoped patient search, profile, appointment history, and conversation history.                          |
| `platform/`      | Platform Owner bootstrap, clinic provisioning, and Meta Embedded Signup sessions.                              |
| `reminders/`     | Reminder policy, durable queue jobs, reconciliation, processing, and cancellation safety.                      |
| `schedules/`     | Doctor weekly hours, breaks, and date exceptions.                                                              |
| `services/`      | Service CRUD, duration, fee, currency, activation, and assigned doctors.                                       |
| `team/`          | Clinic users, invitations/provisioning, roles, and membership state.                                           |
| `tenancy/`       | Resolves authorized clinic membership and enforces server-side RBAC.                                           |
| `whatsapp/`      | Meta connection, encrypted credentials, webhooks, queues, provider adapter, templates, and sending.            |

### Important automation files

| File                                            | What it does                                                                        |
| ----------------------------------------------- | ----------------------------------------------------------------------------------- |
| `automation/conversation-state.ts`              | Defines persisted bot states and booking context.                                   |
| `automation/conversation-state-machine.ts`      | Routes global commands and state transitions.                                       |
| `automation/conversation-automation.service.ts` | Coordinates conversation processing and stops automation in HUMAN mode.             |
| `automation/booking-flow.service.ts`            | Service → doctor → date → time → confirmation booking flow.                         |
| `automation/appointment-flow.service.ts`        | My Appointment, reschedule, and cancel flows.                                       |
| `automation/information-flow.service.ts`        | Timings, fees, services, address, and opening-hours responses.                      |
| `automation/interaction-payload.codec.ts`       | Signs button/list payloads so patient replies cannot safely forge clinic resources. |
| `availability/slot-engine.ts`                   | Pure slot-generation rules.                                                         |
| `availability/availability.service.ts`          | Loads clinic data and calls the slot engine.                                        |

### WhatsApp folder

| Folder or file                                     | What it does                                                                                          |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `whatsapp/connection/`                             | Saves, validates, repairs, and reports each clinic's Meta connection.                                 |
| `whatsapp/credentials/credential-cipher.ts`        | Encrypts and decrypts provider secrets with versioned keys.                                           |
| `whatsapp/provider/messaging-provider.ts`          | Provider-neutral interface used by business modules.                                                  |
| `whatsapp/meta/meta-whatsapp-provider.ts`          | Only place that maps neutral messages to Meta Graph API requests.                                     |
| `whatsapp/meta/meta-webhook-parser.ts`             | Converts Meta webhook JSON into normalized events.                                                    |
| `whatsapp/webhooks/whatsapp-webhook.controller.ts` | Public GET challenge and signed POST webhook routes.                                                  |
| `whatsapp/webhooks/webhook-ingestion.service.ts`   | Verifies signatures, resolves clinic identity, deduplicates events, stores them, and queues work.     |
| `whatsapp/processing/`                             | Processes stored inbound events under conversation locks.                                             |
| `whatsapp/outbound/`                               | Applies messaging policy, persists outbound messages, sends through queues, and stores status/errors. |
| `whatsapp/read-receipts/`                          | Sends provider read receipts independently from business replies.                                     |
| `whatsapp/templates/`                              | Synchronizes approved Meta templates and validates reminder mappings.                                 |
| `whatsapp/whatsapp.config.ts`                      | Central Graph API URL, version, request timeout, and provider configuration.                          |

## 7. Shared packages

### `packages/contracts`

Contains Zod schemas and TypeScript types shared by the API and admin. This
prevents the frontend and backend from silently disagreeing about response
shapes.

Important files include `auth.ts`, `clinic.ts`, `appointment.ts`,
`availability.ts`, `conversation.ts`, `patient.ts`, `platform.ts`,
`schedule.ts`, `settings.ts`, `operations.ts`, and `whatsapp-template.ts`.

### `packages/database`

| Path                                     | What it does                                                   |
| ---------------------------------------- | -------------------------------------------------------------- |
| `packages/database/prisma/schema.prisma` | Authoritative relational data model, indexes, and constraints. |
| `packages/database/prisma/migrations/`   | Forward-only production database migrations.                   |
| `packages/database/prisma.config.ts`     | Prisma paths and database configuration.                       |
| `src/database-client.ts`                 | Creates the PostgreSQL-backed Prisma client.                   |
| `src/index.ts`                           | Public package exports.                                        |
| `src/generated/`                         | Prisma-generated types/client. Do not edit manually.           |

Main database records include clinics, users, clinic memberships, WhatsApp
connections, doctors, services, schedules, patients, appointments, appointment
events, conversations, messages, webhooks, reminders, templates, sessions, and
audit logs.

### Other packages

| Package                  | Purpose                                                                |
| ------------------------ | ---------------------------------------------------------------------- |
| `packages/config`        | Small shared environment/configuration helpers.                        |
| `packages/ui`            | Shared UI exports used by the admin application.                       |
| `packages/test-fixtures` | Sanitized examples for tests only; production must not depend on them. |

## 8. Infrastructure files

| File                                       | What it does                                                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `infra/docker/compose.yaml`                | Starts local PostgreSQL 18 and Redis 8 with persistent named volumes and health checks.                 |
| `infra/scripts/whatsapp-local-tunnel.mjs`  | Starts a development-only Cloudflare Quick Tunnel and prints the Meta callback URL.                     |
| `infra/deployment/api.Dockerfile`          | Builds one production image used by API, worker, and migration processes.                               |
| `infra/deployment/admin.Dockerfile`        | Builds the standalone Next.js production image.                                                         |
| `infra/deployment/compose.production.yaml` | Reference production process topology; expects external PostgreSQL/Redis and external secret injection. |
| `infra/deployment/.env.production.example` | Minimal production environment template; never put real values in Git.                                  |
| `infra/deployment/least-privilege.sql`     | Reference database-role hardening. Review with the database owner before applying.                      |

## 9. Generated folders you normally do not edit

| Folder                             | Meaning                                                      |
| ---------------------------------- | ------------------------------------------------------------ |
| `node_modules/`                    | Installed dependencies. Regenerated by `pnpm install`.       |
| `apps/api/dist/`                   | Compiled API/worker JavaScript. Regenerated by `pnpm build`. |
| `apps/admin/.next/`                | Compiled Next.js development/production output.              |
| `.turbo/`                          | Turborepo cache and logs.                                    |
| `packages/*/dist/`                 | Compiled shared packages.                                    |
| `packages/database/src/generated/` | Prisma-generated client code.                                |
| `*.tsbuildinfo`                    | TypeScript incremental-build cache.                          |

Edit source files under `src/`, `app/`, `components/`, `lib/`, Prisma schema,
migrations, and documentation instead.

## 10. How a WhatsApp message moves through the system

```mermaid
sequenceDiagram
  participant P as Patient
  participant M as Meta
  participant A as API webhook
  participant DB as PostgreSQL
  participant Q as Redis/BullMQ
  participant W as Worker

  P->>M: Sends Hi or selects a button
  M->>A: Signed POST /webhooks/whatsapp
  A->>A: Verify signature and phone identity
  A->>DB: Store idempotent webhook event
  A->>Q: Queue inbound processing
  A-->>M: Return HTTP success quickly
  Q->>W: Process webhook job
  W->>DB: Lock conversation and save inbound message
  W->>DB: Run deterministic state machine
  W->>DB: Save outbound message
  W->>Q: Queue outbound send
  Q->>W: Send job
  W->>M: Meta Graph API message request
  W->>DB: Store provider ID and SENT/FAILED state
  M-->>A: Delivery/read/failed status webhook
  M-->>P: WhatsApp reply
```

Important behavior:

- repeated Meta events do not repeat the business action;
- conversation locks prevent simultaneous replies from corrupting bot state;
- HUMAN mode prevents automatic bot replies;
- a slot is checked again transactionally before booking;
- message status progresses through queued/sent/delivered/read/failed;
- provider secrets are decrypted only in memory when required.

## 11. Local development procedure

### Prerequisites

- Node.js 24 or newer
- pnpm 11
- Docker Desktop with Docker Compose
- Git

### First startup

From `D:\Project\New folder`:

```powershell
Copy-Item .env.example .env
pnpm.cmd install --frozen-lockfile
pnpm.cmd infra:up
pnpm.cmd db:deploy
pnpm.cmd dev
```

Then open:

- Admin: `http://localhost:3000`
- API readiness: `http://localhost:3001/health/ready`
- API documentation in development: `http://localhost:3001/api/docs` (disabled by default in production)

The local `pnpm dev` command runs API and admin together. Local API queue workers
run inside the API when `QUEUE_WORKERS_ENABLED=true`.

### Local Meta webhook testing

Open a second PowerShell window:

```powershell
cd 'D:\Project\New folder'
pnpm.cmd whatsapp:tunnel
```

Copy the printed callback URL into Meta. Keep the API and tunnel terminals open.
A Quick Tunnel URL changes whenever it restarts and must never be used as the
permanent production callback.

### Normal quality commands

```powershell
pnpm.cmd format:check
pnpm.cmd lint
pnpm.cmd typecheck
pnpm.cmd test
pnpm.cmd test:integration
pnpm.cmd test:e2e
pnpm.cmd build
```

## 12. Environment variables

Use `.env.example` as the complete reference. Never commit actual values.

### Runtime and browser URLs

| Variable                   | Purpose                                                                                     |
| -------------------------- | ------------------------------------------------------------------------------------------- |
| `NODE_ENV`                 | `development`, `test`, or `production`.                                                     |
| `API_PORT`                 | API listening port; default is `3001`.                                                      |
| `ADMIN_BASE_URL`           | Exact allowed admin origin used by API CORS, for example `https://admin.example.com`.       |
| `NEXT_PUBLIC_API_BASE_URL` | Public versioned API URL compiled into admin, for example `https://api.example.com/api/v1`. |
| `APP_RELEASE`              | Release ID or Git commit used in operations/logging.                                        |
| `ENFORCE_HTTPS`            | Must be `true` behind production HTTPS.                                                     |
| `TRUST_PROXY_HOPS`         | Exact number of trusted reverse proxies.                                                    |

### Data and queues

| Variable                | Purpose                                                        |
| ----------------------- | -------------------------------------------------------------- |
| `DATABASE_URL`          | PostgreSQL connection string.                                  |
| `REDIS_URL`             | Redis connection string, preferably private TLS in production. |
| `QUEUE_WORKERS_ENABLED` | `false` for production API; `true` for worker.                 |
| `REDIS_REQUIRED`        | Keep `true` in production readiness checks.                    |

### Authentication and encryption

| Variable                              | Purpose                                                          |
| ------------------------------------- | ---------------------------------------------------------------- |
| `AUTH_SECRET`                         | High-entropy signing secret of at least 32 characters.           |
| `TOKEN_ENCRYPTION_KEY`                | Base64url 32-byte key for encrypted clinic Meta credentials.     |
| `TOKEN_ENCRYPTION_KEY_VERSION`        | Current encryption-key version.                                  |
| `TOKEN_ENCRYPTION_KEYS_JSON`          | Previous keys retained temporarily during rotation.              |
| `WHATSAPP_INTERACTION_SIGNING_SECRET` | Optional separate key for signed WhatsApp button/list payloads.  |
| `PLATFORM_BOOTSTRAP_TOKEN`            | One-time first Platform Owner bootstrap token; remove after use. |

### Meta

| Variable                            | Purpose                                                                                                          |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `META_APP_ID`                       | Provider-owned Meta app ID.                                                                                      |
| `META_APP_SECRET`                   | Verifies signed webhook POST requests.                                                                           |
| `META_WEBHOOK_VERIFY_TOKEN`         | High-entropy platform callback verification token.                                                               |
| `META_EMBEDDED_SIGNUP_CONFIG_ID`    | Embedded Signup configuration ID.                                                                                |
| `META_EMBEDDED_SIGNUP_REDIRECT_URI` | Exact HTTPS URI registered in Login for Business; validated before signup but not sent in the SDK code exchange. |
| `WHATSAPP_GRAPH_API_VERSION`        | Centrally pinned Meta Graph API version.                                                                         |
| `WHATSAPP_REQUEST_TIMEOUT_MS`       | Timeout for provider requests.                                                                                   |

### Operations

| Variable                              | Purpose                                |
| ------------------------------------- | -------------------------------------- |
| `LOG_LEVEL`                           | Structured log level.                  |
| `SENTRY_DSN`                          | Optional error-reporting endpoint.     |
| `METRICS_BEARER_TOKEN`                | Protects `/metrics` in production.     |
| `API_DOCS_ENABLED`                    | Explicitly enables production Swagger. |
| `PAYLOAD_RETENTION_ENABLED`           | Enables raw provider-payload cleanup.  |
| `RAW_PROVIDER_PAYLOAD_RETENTION_DAYS` | Raw payload retention period.          |

### Important current deployment note

The root `.env.example` is the complete environment reference. The current
`infra/deployment/.env.production.example` and reference Compose file are
minimal. Before a full Meta production launch, the deployment secret injection
must also pass `META_WEBHOOK_VERIFY_TOKEN`, the Embedded Signup variables,
`WHATSAPP_INTERACTION_SIGNING_SECRET` when independently configured, and any
temporary `PLATFORM_BOOTSTRAP_TOKEN` used for first initialization. Remove the
bootstrap token after creating the first Platform Owner.

## 13. Recommended production topology

Use stable HTTPS domains under the same parent domain, for example:

```text
https://admin.example.com     Next.js admin
https://api.example.com       NestJS API and Meta webhook
```

Keeping both under `example.com` supports the current secure same-site session
design.

Run these processes separately:

| Process   | Command                              | Public?    | Workers enabled? |
| --------- | ------------------------------------ | ---------- | ---------------- |
| Migration | `pnpm db:deploy`                     | No         | No               |
| API       | `node dist/main.js`                  | Yes, HTTPS | `false`          |
| Worker    | `node dist/worker.js`                | No         | `true`           |
| Admin     | `node server.js` in standalone image | Yes, HTTPS | Not applicable   |

Use managed PostgreSQL and managed Redis in the same private region as the API
and worker. Do not expose PostgreSQL, Redis, the worker, or migration process to
the public internet.

## 14. Production hosting procedure

### Step 1: Prepare production services

Provision:

1. a managed PostgreSQL database with encryption, automated backups, and
   point-in-time recovery;
2. a managed Redis instance with authentication/TLS, persistence suitable for
   BullMQ, and eviction disabled for queue keys;
3. a container registry;
4. a container/runtime platform for API, worker, migration, and admin;
5. DNS and TLS for the stable admin and API domains;
6. a secret manager;
7. centralized logs, metrics, alerts, and error reporting.

### Step 2: Configure production secrets

Start from `.env.example` and `infra/deployment/.env.production.example`. Store
values in the hosting platform's secret manager, not in Git and preferably not
in a permanent plaintext file.

Use:

```text
ADMIN_BASE_URL=https://admin.example.com
NEXT_PUBLIC_API_BASE_URL=https://api.example.com/api/v1
ENFORCE_HTTPS=true
TRUST_PROXY_HOPS=<exact proxy count>
REDIS_REQUIRED=true
```

Generate independent high-entropy authentication, metrics, callback, signing,
and encryption secrets. Record encryption-key versions in the approved key
manager because losing them makes stored clinic Meta credentials unreadable.

### Step 3: Build immutable images

From the repository root:

```powershell
docker build -f infra/deployment/api.Dockerfile -t clinic-api:<release-id> .
docker build `
  --build-arg NEXT_PUBLIC_API_BASE_URL=https://api.example.com/api/v1 `
  -f infra/deployment/admin.Dockerfile `
  -t clinic-admin:<release-id> .
```

Scan, tag, and push the images to the private registry. The API image is reused
for API, worker, and migration processes.

### Step 4: Run database migrations once

Take/confirm a backup first. Then run the exact release image once with workers
disabled:

```powershell
docker compose `
  --env-file <production-secret-env> `
  -f infra/deployment/compose.production.yaml `
  --profile migration run --rm migrate
```

Also verify:

```powershell
pnpm.cmd --filter @clinic/database db:status
```

Never use `prisma db push` in production. Never edit an already-applied
migration.

### Step 5: Deploy API

Deploy one API instance first with:

```text
command: node dist/main.js
QUEUE_WORKERS_ENABLED=false
```

Route `https://api.example.com` to port `3001`. Confirm:

```text
GET https://api.example.com/health/live
GET https://api.example.com/health/ready
```

Both should return success before continuing.

### Step 6: Deploy worker

Deploy one private worker process using the same API image:

```text
command: node dist/worker.js
QUEUE_WORKERS_ENABLED=true
```

Do not expose a worker port. Start with one worker and scale only after checking
provider rate limits, queue latency, and idempotency metrics.

### Step 7: Deploy admin

Deploy the admin image on port `3000` and route
`https://admin.example.com` to it. `NEXT_PUBLIC_API_BASE_URL` must be correct at
admin **build time**, because it is a public browser setting.

Test login, clinic selection, dashboard, appointments, Inbox, doctors, services,
patients, and Settings.

### Step 8: Configure Meta with the stable API domain

Use this production callback shape:

```text
https://api.example.com/webhooks/whatsapp
```

In Meta:

1. enter the stable callback URL;
2. enter the production `META_WEBHOOK_VERIFY_TOKEN`;
3. verify and save;
4. subscribe the app/WABA to the `messages` webhook field;
5. configure the provider-owned Meta app and Embedded Signup;
6. validate each clinic's selected WABA and phone-number ID;
7. use permanent production credentials managed by the proper Meta business
   account—not development temporary tokens;
8. configure billing and approved templates where Meta requires them.

Cloudflare Quick Tunnel URLs are development-only and should not appear in the
production Meta callback.

### Step 9: Production smoke test

With consented test accounts:

1. log in as Platform Owner;
2. verify clinic isolation and first-owner access;
3. verify doctor, service, assignment, and schedule configuration;
4. send `Hi` to the clinic WhatsApp number;
5. complete one booking;
6. verify it appears immediately in the admin app;
7. reschedule and cancel a test appointment;
8. request a receptionist and verify the bot stops;
9. send a manual Inbox reply;
10. resume the bot;
11. verify sent/delivered/read/failed states;
12. verify one approved-template reminder;
13. check logs, `/metrics`, alerts, failed-work view, and audit records.

## 15. Release order

Use this order for every production update:

1. run format, lint, typecheck, unit, integration, E2E, and build checks;
2. review migration SQL;
3. confirm database backup/PITR health;
4. build and publish immutable images;
5. run migrations once;
6. deploy API and pass readiness;
7. deploy worker and check queues;
8. deploy admin;
9. perform smoke tests;
10. record the release ID and evidence.

If business processing is broken, stop the worker first. Roll application
images back only to a schema-compatible release. Do not improvise a destructive
database rollback; restore or ship an approved forward migration.

## 16. Backups and recovery

- PostgreSQL is the recovery ledger and must have automated backups/PITR.
- Test a database restore before onboarding a real clinic and regularly after
  launch.
- Store logical backups encrypted outside the application host.
- Redis is not the only evidence of pending work. Reconcile jobs from
  PostgreSQL after an outage.
- Never restore directly over production without an approved recovery plan.
- Retain the matching credential-encryption key versions during restore and
  rotation.

See `docs/operations/backup-restore.md` and
`docs/operations/queue-recovery.md` for the detailed procedures.

## 17. Security rules for hosting

- Never place secrets in source code, Docker image layers, screenshots, logs, or
  tickets.
- Use HTTPS only and configure the exact proxy hop count.
- Keep admin/API on the same parent domain for the current session model.
- Restrict database and Redis to private networking.
- Run containers as non-root; the provided Dockerfiles already create a
  `clinic` user.
- Protect `/metrics` with `METRICS_BEARER_TOKEN`.
- Rotate authentication, provider, and encryption secrets using documented
  procedures.
- Keep Meta tokens encrypted at rest.
- Keep every clinic-owned query tenant scoped.
- Do not log patient message bodies or provider payloads.
- V1 is appointment operations, not an EMR; do not add clinical notes,
  diagnosis, prescriptions, or reports.

## 18. Monitoring checklist

Monitor:

- `/health/live` and `/health/ready`;
- HTTP 5xx rate and latency;
- failed webhook events;
- failed outbound messages;
- failed reminders;
- Redis availability and queue depth;
- PostgreSQL availability, connections, storage, and backup status;
- WABA credential/subscription state;
- time since the last webhook and successful outbound;
- human handoff waiting time;
- certificate/domain expiration;
- Meta provider errors and rate limiting.

Use request IDs to correlate incidents. Do not copy raw patient/provider data
into an incident report.

## 19. Common problems

| Symptom                                 | Likely cause                                                                   | First check                                                   |
| --------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| Admin site opens but data does not load | API URL, CORS, API readiness, or authentication failure                        | `NEXT_PUBLIC_API_BASE_URL`, `ADMIN_BASE_URL`, `/health/ready` |
| Patient message never appears           | Meta callback, webhook subscription, DNS/TLS, signature, or phone ID mismatch  | Last webhook timestamp and public callback                    |
| Inbound appears but no reply arrives    | Worker/Redis stopped, human mode, expired Meta token, provider rejection       | Message failure code and queue health                         |
| `PROVIDER_AUTHENTICATION_FAILED`        | Expired/revoked clinic Meta access token                                       | Replace and validate the access token                         |
| No doctor is shown                      | Service has no active doctor assignment                                        | Doctors/Services assignment settings                          |
| No time is shown                        | No schedule on that date, break/leave, lead time, horizon, or fully booked day | Doctor schedule and availability endpoint                     |
| Reminder is not sent                    | Missing approved template/mapping, cancelled appointment, or queue failure     | Reminder record and template status                           |
| Quick Tunnel stopped                    | Development terminal closed or temporary hostname expired                      | Restart `pnpm whatsapp:tunnel` and update Meta                |
| Production login/cookie failure         | Admin/API are cross-site or proxy/TLS/CORS settings are wrong                  | Same parent domain, HTTPS, `ADMIN_BASE_URL`, proxy count      |

## 20. Existing detailed documentation

Use this guide for orientation, then use the focused documents for operations:

| Document                                 | Purpose                                              |
| ---------------------------------------- | ---------------------------------------------------- |
| `docs/deployment/production.md`          | Production topology and release sequence.            |
| `docs/deployment/migrations.md`          | Safe forward-only migration procedure.               |
| `docs/operations/backup-restore.md`      | Backup and restore drills.                           |
| `docs/operations/queue-recovery.md`      | Durable job failure and replay procedure.            |
| `docs/operations/observability.md`       | Logs, metrics, redaction, and alerts.                |
| `docs/operations/credential-rotation.md` | Encryption-key rotation.                             |
| `docs/whatsapp/local-meta-testing.md`    | Local Meta and tunnel testing.                       |
| `docs/whatsapp/webhook-ingestion.md`     | Signature verification, deduplication, and queueing. |
| `docs/whatsapp/message-lifecycle.md`     | Inbound/outbound message states and retries.         |
| `docs/whatsapp/meta-onboarding.md`       | Provider/clinic Meta ownership and Embedded Signup.  |
| `docs/WHATSAPP_BOOKING_FLOW.md`          | Simple patient booking flow.                         |
| `docs/pilot/manual-checklist.md`         | Manual pilot acceptance checklist.                   |
| `docs/runbooks/troubleshooting.md`       | Production troubleshooting.                          |
| `docs/IMPLEMENTATION_STATUS.md`          | Current implementation and verification state.       |

## 21. Short summary

The repository is a pnpm/Turborepo monorepo. Next.js provides the admin UI,
NestJS provides the API and worker, Prisma/PostgreSQL stores business state, and
Redis/BullMQ runs durable asynchronous work. For production, deploy admin, API,
worker, and migrations as separate process types; use managed PostgreSQL and
Redis; expose only stable HTTPS admin/API domains; configure Meta to call the
stable API webhook; protect all secrets; migrate before starting workers; and
verify one complete patient journey before onboarding clinics.
