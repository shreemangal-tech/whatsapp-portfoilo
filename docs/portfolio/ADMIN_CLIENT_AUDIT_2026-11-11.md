# Admin and client audit — 2026-11-11

Reviewed application commit ef0fc00 and documentation commit a2f8f1e on codex/admin-client-audit-20261111.

## Assessment

The local preview supports admin login and business listing, and the earlier local checks demonstrated owner login and profile reads. It is not ready for client onboarding and live WhatsApp acceptance. This review traces source paths and checks runtime configuration. It does not constitute browser, concurrency, delivery, billing or full regression verification. No new test suites or real messages were run for this audit.

## Confirmed source findings

### A1 — P1 — Platform admin cannot recover a forgotten password

Evidence: apps/api/src/platform/platform.service.ts bootstrap creates a PLATFORM_OWNER without emailVerifiedAt, businessSignupAt or a tenant membership. apps/api/src/auth/password-reset.service.ts request requires verified email plus a business signup or owner membership. reset repeats those eligibility restrictions.

Trigger: the freshly created platform administrator selects Forgot password. The generic success response is returned, but no eligible account is selected. Configuring mail alone does not fix this.
Impact: loss of the sole admin password requires operator intervention.
Proposed fix: provide an explicitly secured platform-admin verification and recovery flow, with single-use tokens and session revocation. Do not silently mark an email verified.
Acceptance: admin recovery succeeds after identity verification, invalid/expired tokens fail, and old sessions are revoked.

### A2 — P1 — Admin cannot provision for an existing self-registered client

Evidence: apps/api/src/platform/platform.service.ts provisionClinic always calls transaction.user.create. The email column is unique. apps/api/src/auth/owner-activation.service.ts register creates that user before any workspace exists.
Trigger: a client signs up first, then asks the provider to finish workspace creation using the same email.
Result: provisioning rolls back with PLATFORM_CLINIC_OR_OWNER_CONFLICT even when the client owns no workspace.
Proposed fix: explicitly support linking an eligible verified, unassigned account under a user lock and audit. Preserve the one-account/one-workspace rule and never attach a foreign tenant account.
Acceptance: existing eligible client provisioning and concurrent owner/admin creation produce exactly one workspace.

### A3 — P1 — Businesses with the same name cannot both use admin onboarding

Evidence: apps/admin/components/platform-workspace.tsx derives slug using clinicSlug(form.clinicName). apps/admin/lib/clinic-form-options.ts produces a deterministic slug. packages/database/prisma/schema.prisma makes Clinic.slug globally unique. The form offers no independent slug field.
Trigger: two unrelated businesses both named Acme attempt provider onboarding.
Result: the second receives a conflict despite having a different owner email.
Proposed fix: generate a collision-resistant identifier server-side and preserve the business display name.
Acceptance: same-name businesses create successfully and remain isolated.

### A4 — P1 — Hindi-only names fail provider onboarding

Evidence: clinicSlug in apps/admin/lib/clinic-form-options.ts removes every character outside a-z and 0-9. packages/contracts/src/platform.ts requires a nonempty slug.
Trigger: provider enters a business name consisting entirely of Devanagari characters.
Result: the generated slug is empty and API validation fails. Owner self-creation uses randomUUID and does not have this restriction.
Proposed fix: use the same server-generated identifier policy for both creation paths.
Acceptance: Hindi, accented, mixed-script and punctuation-only display names are handled according to a documented name policy.

### A5 — P1 — Self-signup hides a verification-email delivery failure

Evidence: apps/api/src/auth/owner-activation.service.ts register awaits issueForOwner but discards its FAILED status and returns the verification-link message. apps/admin/components/clinic-workspace.tsx register displays it and moves to sign-in. Provider provisioning already surfaces activationEmailStatus.
Trigger: mail configuration is missing or the provider rejects delivery.
Impact: a new client waits for a link that was never sent and cannot complete signup.
Proposed fix: expose a safe service-delivery failure and retry path while preserving anti-enumeration behavior for existing accounts. Keep email verification mandatory.
Acceptance: unavailable mail, provider rejection, resend and duplicate signup all show truthful states without exposing account existence.

### A6 — P2 — Platform UI still presents the generic product as a clinic system

Evidence: apps/admin/components/clinic-workspace.tsx platformNavigation labels the business list Clinics. apps/admin/components/platform-workspace.tsx renders an unconditional Clinics heading and clinic setup text even when portfolio is true.
Impact: a provider serving freelancers, stores or agencies sees medical terminology and cannot tell whether the correct product is open.
Proposed fix: use business labels throughout portfolio mode while preserving legacy-mode labels.
Acceptance: portfolio admin navigation, list, empty states, billing selectors and detail copy use consistent business terminology.

## Product decision requiring clarification

Suspended businesses cannot be inspected through the business workspace. The platform list disables Open workspace for non-ACTIVE entries, and ClinicContextGuard also requires ACTIVE for platform support. This may be intentional suspension policy, but it conflicts with a broad interpretation of the request that the provider can see everything. Decide whether admins should have audited read-only access during suspension. Do not restore owner access or sending merely to permit support inspection.

## Observed deployment blockers

The running local API has no MAIL_API_KEY, MAIL_FROM, META_APP_ID or META_APP_SECRET. This was checked as presence booleans without exposing credentials. Email onboarding and Meta connection cannot be accepted in this environment. The preview was deliberately configured with messaging workers disabled in the preceding setup. Actual delivery, reminders and receipt reconciliation need the configured deployment and separate-number pilot.

## Reviewed safeguards and limits

- Workspace self-creation locks the user and checks prior memberships inside the transaction.
- Tenant guards verify membership and deny business staff roles and legacy-only routes.
- Platform business support rejects mutation methods server-side.
- Manual business follow-up checks human handoff, consent, template eligibility and inquiry conditions through the existing sender.
- Meeting notification code persists notice/message links and contains reconciliation and transaction locking.

These are source observations. They do not establish that races, retries, callback ordering or browser flows pass under execution. No P0 exploit was demonstrated in this review.

## Recommended acceptance order

1. Resolve A1–A5 before client onboarding.
2. Complete generic admin terminology and decide suspended-business visibility.
3. Configure email and exercise signup, verification, resend, recovery and plan assignment end to end.
4. Exercise admin support and owner journeys on desktop and mobile, including permissions and expired plans.
5. Execute tenant-isolation, booking concurrency, outbox crash/retry and webhook replay checks.
6. Perform the authorized separate-number Meta pilot with approved templates and delivery receipts.

Audit findings above are recorded for implementation. They have not been fixed by this report.
