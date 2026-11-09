# Firebase Migration — 41-Model Parity, Routes and Dependency Matrix

**Status:** Historical S00 mapping baseline; the parallel native implementation is
now partial. Current local implementation and verification evidence are recorded
in [Implementation Status](../IMPLEMENTATION_STATUS.md). The original source is
repository `main` SHA `978c639e819104d965853d7752803509dcc9edeb`. The model proposals
below remain a **mapping hypothesis**, not evidence that every model, constraint,
query, workflow or cloud gate has passed. All models below are from the baseline
`packages/database/prisma/schema.prisma`; every current invariant still requires
its own completion evidence.

## 1. Data model migration register (exact 41 model names)

**Legend:** T=clinic-scoped entity; G=global/platform identity or catalog; S=sensitive/server only. Key strategy: explicit stable ID, tenant path prefix, authoritative uniqueness-claim doc in a single transaction for properties marked `@unique` or `@@unique`; record API and projection/index parity before conversion. Cross-clinic/global lookups must never accidentally expose clinic data.

|   # | Existing Prisma model                  | Scope / proposed ownership                       | Invariants and target handling                                                                                                      |
| --: | -------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
|   1 | TokenQueueSession                      | T — tokenSessions                                | Unique doctor + start/end; timezone/local date; nextTokenNumber transactional monotonic; mode/status.                               |
|   2 | TokenQueueEntry                        | T — tokenEntries                                 | Unique queueSession + tokenNumber AND unique appointment link; expected-current CAS; never reuse tokens.                            |
|   3 | AppointmentPortalGrant                 | T/S — portalGrants                               | Globally unique tokenHash; clinic+appointment binding; expiry, revocation, rotation.                                                |
|   4 | AppointmentPortalSession               | T/S — portalSessions                             | Unique sessionTokenHash; one grant/appointment linkage; inactivity + absolute expiry; CSRF/step-up.                                 |
|   5 | AppointmentPortalVerificationChallenge | T/S — portalChallenges                           | Hashed OTP, attempts, validity, message linkage; no raw OTP persistent storage.                                                     |
|   6 | AppointmentPortalActionIntent          | T/S — portalIntents                              | Single-use reschedule/cancel intent; target queue slot; expire/consume atomically.                                                  |
|   7 | AppointmentPortalIdempotencyResult     | T/S — portalIdempotency                          | Unique portalSessionId + idempotencyKey; payload digest must match; exact cached result replay.                                     |
|   8 | Clinic                                 | G/T root — clinics                               | Unique slug, status, soft deletion, locale/currency, timezone, subscription/config and audit scope.                                 |
|   9 | ClinicOpeningHour                      | T — clinicHours                                  | Unique clinic + weekday + start/end civil time; preserve split intervals and timezone.                                              |
|  10 | User                                   | G/S — users                                      | Unique nullable email and loginId; stable linked identity, activation, verified email, disabled state.                              |
|  11 | AuthSession                            | G/S — legacy sessions / Firebase identity bridge | Rotating refresh hash and revocation semantics; only retire with verified Firebase Auth replacement.                                |
|  12 | PasswordResetToken                     | G/S — identityTokens or Firebase Auth equivalent | Hashed one-use token/expiry; preserve anti-enumeration and reset semantics.                                                         |
|  13 | EmailVerificationToken                 | G/S — identityTokens or Firebase Auth equivalent | Hashed one-use token, delivery attempt/error and verification record.                                                               |
|  14 | ClinicUser                             | T — members                                      | Unique (clinicId,userId); memberships with status/role, doctor association, cross-clinic identity.                                  |
|  15 | StaffPermission                        | T — staffPermissions                             | Unique (clinicUserId,permissionKey); computed role overrides + entitlement interaction.                                             |
|  16 | Plan                                   | G — plans                                        | Unique code, immutable version behavior, archive rules, billing currency.                                                           |
|  17 | PlanFeature                            | G — planFeatures                                 | Unique composite (planId,featureKey); features, dependencies, limits and enabled status.                                            |
|  18 | ClinicSubscription                     | T — subscription/current                         | Unique clinicId, plan linkage, active/grace/payment-due/suspended state, time boundaries.                                           |
|  19 | Payment                                | T — payments                                     | Unique (clinicId,idempotencyKey); monetary precision, period boundaries and actor audit.                                            |
|  20 | WhatsAppConnection                     | T/S — whatsappConnections                        | Unique per clinic, unique (provider,phoneNumberId) and verifyTokenHash; encryption/versioning, Meta registration state.             |
|  21 | WhatsAppOnboardingSession              | T/S — onboardingSessions                         | Unique stateHash, expiry/replay protection, clinic/Meta signup association.                                                         |
|  22 | WhatsAppPlatformState                  | G/S — whatsappPlatformState                      | Platform-scoped Meta state/config; no client reads.                                                                                 |
|  23 | Doctor                                 | T — doctors                                      | Unique (clinicId,userId) when populated; identity, status, time or token mode and linked schedules.                                 |
|  24 | Service                                | T — services                                     | Unique (clinicId,name); active/soft-delete, duration and fee.                                                                       |
|  25 | Specialization                         | G — specializations                              | Shared catalog category/name/status and safe queries.                                                                               |
|  26 | DoctorService                          | T — doctorServices                               | Composite (doctorId,serviceId) unique, same-clinic association validation.                                                          |
|  27 | DoctorWeeklySchedule                   | T — doctorScheduleRules                          | Weekday/local civil times, timezone + inheritance, rules conflicts and versioning.                                                  |
|  28 | DoctorScheduleBreak                    | T — doctorScheduleBreaks                         | Break overlap rules, weekdays, clinic ownership.                                                                                    |
|  29 | DoctorScheduleException                | T — doctorScheduleExceptions                     | Unique (doctorId,localDate); leave/override, future-booking guards.                                                                 |
|  30 | Patient                                | T/S — patients                                   | Unique (clinicId,whatsappE164); reuse per clinic, soft deletion and normalized phone.                                               |
|  31 | Appointment                            | T/S — appointments                               | Globally unique bookingReference; parent/doctor/patient status, TIME_SLOT overlaps and TOKEN_QUEUE hidden capacity; schedule audit. |
|  32 | AppointmentEvent                       | T/S — appointmentEvents                          | Immutable append-only events, actor/status/source/time sequence, no gaps after mutation.                                            |
|  33 | Conversation                           | T/S — conversations                              | Unique (clinicId,patientId,whatsappPhoneNumberId); BOT/HUMAN, assignee/takeover, unread/status timestamps.                          |
|  34 | Message                                | T/S — messages                                   | Unique (clinicId,providerMessageId); direction/status, send state, provider status, read receipts, content safety.                  |
|  35 | AppointmentNotification                | T/S — appointmentNotifications                   | Unique (clinicId,appointmentId,purpose,generation), one linked message, grant replacement/retry semantics.                          |
|  36 | WebhookEvent                           | T/S — webhookEvents                              | Unique (provider,eventKey); raw verification before storage, durable dedupe and processing history.                                 |
|  37 | ReminderRecord                         | T/S — reminders                                  | Unique (appointmentId,reminderType,scheduledFor), state/cancellation/reconciliation and generation.                                 |
|  38 | MessageTemplate                        | T/S — messageTemplates                           | Unique (clinicId,provider,providerTemplateName,languageCode); approved and authorization state.                                     |
|  39 | MessageTemplateBlueprint               | G — messageBlueprints                            | Unique code, purpose, variables and version; controlled Meta template defaults.                                                     |
|  40 | AuditLog                               | T/S — auditLogs                                  | Immutable actor/entity/request/status before-after; retention even across purges where lawful.                                      |
|  41 | PurgedMessageReference                 | T/S — purgedMessageReferences                    | Composite (clinicId,messageId), unique (clinicId,providerMessageId); preserve tombstone safety after purge.                         |

**Required per-model completion record:** existing SQL constraints/indexes/FKs, all read/write callsites, Firestore path, field schema/Zod converter, deterministic key claims, expected query/index, tenancy guard, deletion semantics, migration transform, sample counts/checksums, failure recovery, corresponding unit/integration tests, reviewer. A row marked complete requires evidence links to CI, not merely code created.

## 2. Cross-model invariants (SQL behavior requiring explicit replacement)

### SQL to Firestore conversion checklist

- `ON DELETE RESTRICT/CASCADE` → explicit dependency preconditions, soft tombstones, resumable audited deletion and referential checks.
- `pg_advisory_xact_lock` doctor/day → authoritative gate document + transactional overlap test; protect all mutation paths including staff, bot, patient portal, mode change and leave update.
- `SELECT ... FOR UPDATE` on token session, patient, appointment, doctor and clinic → transactional read + compare-and-set with versions; abort/retry with bounded attempts; fail closed on contention.
- `SERIALIZABLE/ReadCommitted` transactional semantics → document-level serializable Firestore transaction proof and a mutation-specific test; no assumptions SQL isolation maps 1:1.
- SQL unique and composite keys → canonical namespace/hash doc claims committed with entity write; guard collision/owner mismatch; identity nullable uniqueness consistent with baseline.
- SQL precision `Decimal` / timestamps/date/time → currency minor units or safe strings, Timestamp instants plus clinic local strings; validated conversion/reports.
- SQL relational joins → scoped queries + explicit read models/projections, indexes and cost budget; never use stale projections as source of truth.
- Full-text search / sorting / analytics → bounded indexed lookups, read-time aggregates or purpose-built projections; performance/cost benchmark required.
- Foreign-key guarded cross-resource payments, link rotation, deletion → explicit server checks inside transaction; optimistic retries, stable business error codes.

### Unique-key claim design requirements

- Canonicalize normalized phone (E.164), lowercase email where product intends it, language code, clinic IDs and nullable fields before hashing. Avoid collisions from naïve delimiter concatenation (length-prefix/structured canonical format).
- Never trust a client to write or delete `uniqueKeys` docs; limit to server IAM. Include current owner ID, entity type, version and creation time. Claim existence and entity write together.
- On update from key A to B, claim B before releasing A in the same transaction, conditional on entity owner/version. On soft deletion keep reserved keys according to baseline; on permanent purge review reuse policy.
- Ensure global provider webhook identity semantics do not accidentally change to tenant-only dedupe.

## 3. User-visible feature/service acceptance register

Every row is a release blocker until validated; map old HTTP routes and error contracts using NestJS controllers and `packages/contracts` rather than guessing a URL list.

| Area                        | Existing source / reference test                                                                 | Must remain true                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Clinic create/provision     | `platform/platform.service.ts`, `platform-provisioning.integration-spec.ts`                      | Global owner creates scoped clinic + first-owner onboarding safely; no accidental privileges. |
| Plans/version/entitlements  | `plans`, `subscriptions`, `entitlements`, `permission-boundaries.integration-spec.ts`            | Versioned plans, grace/downgrade, explicit permissions, independent server checks.            |
| Payments                    | `payments/payment.service.ts`, `payments.integration-spec.ts`                                    | Audit actor, valid money and unique idempotency key; retries cannot double record.            |
| Password and invitation     | `auth`, `team`, `staff-password.integration-spec.ts`                                             | Email/loginId, verification, reset, force change and revoked sessions.                        |
| Doctor self-service         | `doctors/doctor-self.controller.ts`, `doctor-identity.integration-spec.ts`                       | Doctor cannot mutate or read another doctor's schedule or queue.                              |
| Clinic settings             | `clinic`, `schedules`, `clinic-settings.integration-spec.ts`                                     | Timezone, hours, breaks and doctor inheritance correctly applied.                             |
| Catalog                     | `doctors`, `services`, `catalog.integration-spec.ts`                                             | Service assignment same-clinic, fees/durations, inactive/archive behavior.                    |
| Availability                | `availability/availability.service.ts`, `availability.integration-spec.ts`                       | Future slots, opening hours, lead time, leave, service durations and bookings match.          |
| TIME_SLOT appointment       | `appointments/appointment-transaction.service.ts`, `appointment-concurrency.integration-spec.ts` | No double booking, correct status machine, events, reminders, atomic reschedule.              |
| TOKEN_QUEUE                 | `token-queue`, `token-queue.integration-spec.ts`, `token-queue-api.integration-spec.ts`          | Monotonic tokens, current entry CAS, capacity, no skipping, safe conversion.                  |
| Patient and history         | `patients`, `appointments`, `patients-workspace.tsx`                                             | Scoped phone and appointment history; no medical notes added.                                 |
| WhatsApp signup             | `whatsapp/connection`, `settings-onboarding.integration-spec.ts`                                 | Phone registration, subscription, test send and no premature CONNECTED status.                |
| Webhooks                    | `whatsapp/webhooks`, `webhook.integration-spec.ts`                                               | Signed raw payload, per-event dedupe, durable ack, replay, status handling.                   |
| Bot flow                    | `automation`, `booking-flow.integration-spec.ts`                                                 | Exactly same menus, validations, booking and expired interaction behavior.                    |
| Two-clinic webhook          | `whatsapp-two-clinic-simulation.integration-spec.ts`                                             | Same patient number across clinics cannot cross routes or expose state.                       |
| Human takeover              | `conversations`, `conversation-handoff.integration-spec.ts`                                      | HUMAN suppresses bot, assignment/unread/manual replies correct.                               |
| Outbound send               | `whatsapp/outbound`, `outbound-message.integration-spec.ts`                                      | Outbox committed, uncertain send not auto-resubmitted, template/window rules.                 |
| Read receipts/status        | `whatsapp/read-receipts`, webhook status tests                                                   | Out-of-order delivery/read callbacks handled without regression.                              |
| Reminder engine             | `reminders`, `reminder-engine.integration-spec.ts`                                               | Correct generation, no cancelled reminder, crash/recovery, template handling.                 |
| Patient portal              | `patient-portal`, `patient-portal-mutation-security.integration-spec.ts`                         | Passwordless grant, OTP, CSRF, step-up, intent replay, safe reschedule.                       |
| Notifications/link rotation | `patient-portal/appointment-link-rotation.ts`, `appointment-notification.integration-spec.ts`    | Invalidate old links after new delivery, do not strand patient on send failure.               |
| Delete/restore/purge        | `record-deletion`, `record-deletion.integration-spec.ts`                                         | Correct blockers, password re-auth, atomic safe audit, idempotent resumed cleanup.            |
| Audit/reports               | `audit`, `reports`, `analytics`                                                                  | Correct counts, scoped list/pagination, no inflated write aggregations.                       |
| Operations/failure replay   | `operations`, `operations.integration-spec.ts`                                                   | Targeted replay, retained failure ledger, metrics and operator permissions.                   |
| Admin UI + portal           | `apps/admin` Playwright, MUI and component suites                                                | Responsive, role-aware, no SSR regression; all workflows pass cross-browser.                  |
| Hosting and operations      | `docs/deployment/production.md`, `docs/operations`                                               | Stable domains, Meta test, health, backups, secrets, monitoring and rollback.                 |

## 4. Dependency sequencing and blocked transitions

- **Identity and membership:** must be defined before any direct Firestore listener permissions. Avoid introducing client reads until role/subscription denial rules pass.
- **Catalog and availability:** must be stable before transactional booking; timetable inheritance/exception semantics form part of booking proof.
- **TIME_SLOT:** must prove overlaps under contention before building token mode or the full bot.
- **TOKEN_QUEUE:** must prove single session counters plus atomic appointment + entry before enabling token patient portal.
- **Webhook persistence and outbox:** need to precede WhatsApp automation; do not send Meta messages inside retried transaction callbacks.
- **Meta provisioning:** still depends on external permissions, templates, review and phone registration; Firebase does not eliminate these external requirements.
- **Delete workflows:** must cover every model and keep tombstones/audits before activating permanent purge.
- **Frontend:** keep legacy API contracts during backend work; no forcing user-visible UI redesign.

## 5. Data export/import design: verification-first

1. Make a read-only snapshot of testing PostgreSQL (no real patient data without explicit authorized safeguards); freeze its creation time and source migration ID.
2. Export each of 41 tables to a versioned, encrypted transfer format with per-table row counts, canonical schema version and SHA256 manifest. Encrypt locally/in transit and restrict storage.
3. Create deterministic mappings for UUID, FK, nullable uniques, money/time, encrypted credentials and auth identities. Recompute references and assert all target document paths exist.
4. Import topological parents before dependents, unique claims and index setup, in bounded resumable checkpoints; pause task triggers/webhooks during backfill. Never send messages during import or accidentally invoke Firestore triggers on restored historical records.
5. Compare row/document count, calculated status and composite key integrity, money totals, appointment occupancy, token sequence/counters, active reminder generations and audit sequences.
6. Run baseline-vs-candidate API contract tests on the same sanitized synthetic snapshot. Record every intentional structural/format change as a reviewed adapter mapping.
7. Re-enable tasks only after dedupe/outbox reconciliation and no-send test mode verified.
8. Record backup URL/ID, manifest hash, migration build SHA, target project, no-go list and reviewer signature.

## 6. Outstanding investigations (must be resolved in S00/S01)

- Exact active user account loginId patterns and staff provisioning; never invent test accounts.
- All SQL migrations with raw custom indexes/constraints and triggers; plain Prisma schema isn't enough to prove full parity.
- Security and auth token revocation effects on existing browser SSE connection.
- Provider identity dedupe across clinics, ambiguous send callbacks and if a processed webhook can be replayed manually.
- Fairness/cost of per-doctor-day Firestore contention and per-clinic conversation listener fan-out at anticipated peak hours.
- Backup/restore export format and safe rules/index backfill before adopting any permanent data migration.
- Branch CI: main only on push; PR should run independently. Validate preview App Hosting build root and pnpm 11 / Node 24 explicitly.
- Audit full public API controller inventory from tree; this matrix is feature coverage, **not** an exhaustive line-by-line endpoint catalog. S00 must produce the machine-readable route comparison.

**Rule:** No row can be marked “done” without linked code, signed CI/staging test and retained regression fixture. A prior PostgreSQL test result is not evidence Firestore passes.
