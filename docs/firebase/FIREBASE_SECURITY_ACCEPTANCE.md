# Firebase Migration — Security, Reliability and Acceptance Catalog

**Status:** Full catalog remains unimplemented; selected S01 local spike tests have executed with recorded passes and failures in [test results](FIREBASE_POC_TEST_RESULTS.md). Those reduced-scope results do not satisfy the full parity catalog. Work stays on `feature/firebase-native-migration`; no cloud deployment or production cutover has occurred.

## 1. Test strategy

**Four test layers, each mandatory:**

1. **Deterministic domain parity:** same normalized fixtures through legacy PostgreSQL domain and candidate Firestore domain. Compare HTTP status/error codes, business result, state transitions, audit/event/outbox effects, time and fees. No mocks of authorization decisions.
2. **Firebase emulator integration:** Firebase Auth/Firestore/Functions emulator suites, default-deny rules assertions, invalid requests, transaction abort injections, fake provider, fake clock, task handler with OIDC mock harness. Emulators do NOT simulate all production retry/quota/latency and credential behaviors.
3. **Real isolated staging project:** Firestore real concurrency, deployed Functions, genuine IAM/OIDC Cloud Tasks, scheduled Functions, App Hosting build and SSE/listener behavior. Use synthetic clinic/patient data and a permitted Meta test number. No real customer data.
4. **End-to-end release proof:** multi-clinic role matrix, browser Chromium/Edge/Firefox/WebKit where supported by CI, onboarding, webhook, chatbot, manual booking, slot/token mode, reminder, portal, deletion, finance, backup/restore, cost and monitoring.

**No-go:** CI/parity data missing; disabled authorization test; skipped test with no issue and owner; any unresolved P0/P1; unverified backup restore; unknown delivery side effect; import count discrepancy; production credential copied into preview.

## 2. Threat model and controls

| Threat                                                   | Required design defense                                                                                                | Proof        |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------ |
| User changes clinic ID/URL/path to read a sibling clinic | Server-derived authorized clinic scope, rules on listener projections, no globally accessible patient lists            | SEC-001…005  |
| Role removed but stale custom claims remain              | Read current memberships/status/entitlement in critical writes; explicit revocation/version checks, cache invalidation | SEC-006…010  |
| Browser calls staff-only Firestore/Admin SDK operation   | All authoritative writes via authenticated server; rules default deny; no credential docs readable                     | SEC-011…013  |
| Compromised shared Meta webhook endpoint                 | Raw-body HMAC verification, constant-time comparison, payload bounds, phone connection lookup and provider ownership   | WEB-001…006  |
| Forged internal tasks                                    | IAM-validated OIDC target/audience and least privilege, reject spoofed headers                                         | TASK-001…003 |
| Worker crash between remote Meta send and DB ack         | SENDING lease + UNCERTAIN, correlated provider callback, never blind resend                                            | MSG-005…010  |
| Duplicate/out-of-order inbound event                     | Immutable provider event key, transaction claim, stale/duplicate event no-op                                           | WEB-007…013  |
| Unauthorized portal mutation                             | Opaque hashed grant/session, Origin+CSRF, short-lived OTP, step-up, intent and idempotency validation                  | PORT-001…013 |
| Blind recursive delete breaks references                 | Blocker graph + staged audited saga, tombstones, current password check                                                | DEL-001…011  |
| Replay costs/denial of service                           | Quotas, rate limits, indexes, max instances, max Tasks rate, bounded payload size and security alerts                  | OPS-001…009  |
| Production secrets in logs/preview                       | Secret Manager, restricted IAM, rotation, redaction, scoped environments                                               | SEC-014…018  |

**Data privacy note:** The current app V1 deliberately does not store diagnosis, prescriptions or clinical notes. Keep it that way. Real patient data requires a separate legal/security review covering Indian regulations, retention agreements and vendor-region commitments.

## 3. Named acceptance scenarios (P0 unless noted)

### A. Tenant, roles, plans, identity (SEC)

- **SEC-001:** Owner of clinic A requests patient/appointment/conversation/doctor/service/plan data of B via altered path, query param, HTTP header and direct Firestore SDK. Expect deny, no partial data.
- **SEC-002:** Same email/user member of A and B can choose one active clinic; tenant data does not leak into the other during rapid switching and stale listener cleanup.
- **SEC-003:** Suspended/inactive clinic cannot process new booking, staff replies or privileged reads; document current message/status handling policy.
- **SEC-004:** Disabled member, deleted staff profile and expired invitation cannot log in, create/read/delete or maintain live listener access.
- **SEC-005:** Unauthenticated user cannot enumerate global lookup docs, users, token claims, Meta connection states, subscription payment logs or audit rows.
- **SEC-006:** Removed permission, changed staff override, downgrade, expired/grace/restricted plan reflected on next protected operation independent of Firebase ID-token refresh.
- **SEC-007:** Doctor-self API only accesses mapped doctor resources; cannot inject another doctorId.
- **SEC-008:** Receptionist cannot obtain Platform Owner actions by changing claim/header/clinicId.
- **SEC-009:** Forced-password-change user cannot bypass through protected backend endpoint or stale cached refresh/session.
- **SEC-010:** Cross-clinic membership with mismatched roles does not take union of privileges.
- **SEC-011:** Firebase Rules simulation denies writes to authoritative appointments, messages, payments, plan entitlements, sessions and secret documents even for otherwise authenticated users.
- **SEC-012:** Firebase Admin SDK bypass of Rules tested through server handlers: every handler performs independent membership/plan checks.
- **SEC-013:** Storage signed links and buckets disallow arbitrary reads/writes; uploaded file sizes/types constrained.
- **SEC-014:** Secret scan catches Meta app token, app secret, OTP pepper, encryption key, auth key and private credential values in code, CI logs, preview env and browser bundle.
- **SEC-015:** Key rotation decrypts old ciphertext, encrypts new, rejects tampering, preserves tenant boundaries, and does not leak secret in failure response.
- **SEC-016:** Revoked identity cannot keep previous privileged stream/listener or mutate via expired/cached JWT.
- **SEC-017:** Client SDK offline persistence does not cache sensitive patient data after account switch/logout; privacy policy and cache reset design tested.
- **SEC-018:** Permission denial logs include actor/request reference but not patient message bodies or secret tokens.

### B. Availability and TIME_SLOT concurrency (BOOK)

- **BOOK-001:** 100 parallel requests for exact same interval produce **at most one success** and no overlapping confirmed/held appointment. Others get stable conflict/result.
- **BOOK-002:** Parallel bookings for 09:00–09:45 vs 09:30–10:00; no overlap even though start times differ.
- **BOOK-003:** Manual staff vs WhatsApp bot vs patient portal concurrently book same doctor/day; all paths synchronize on common guard.
- **BOOK-004:** Two non-overlapping appointments on same day both succeed eventually; no false permanent lock; bounded contention retry.
- **BOOK-005:** Concurrent reschedule A→B and new B booking; exactly one conflicting operation succeeds and all event/reminder side effects match.
- **BOOK-006:** Cancel then book race; no phantom occupancy, duplicate events or wrong reminder generation.
- **BOOK-007:** Doctor leave, schedule update, clinic hours/break update and doctor deactivate compete with booking; never confirm an unavailable slot.
- **BOOK-008:** One clinic patient phone linked to another clinic does not share appointment or rate-limit identity.
- **BOOK-009:** Multiple service durations, multi-break split schedules, lead time, booking horizon and closed days match baseline.
- **BOOK-010:** Midnight, DST forward/back, leap day, near-UTC offset, cross-date local time and IANA zone change match baseline timestamps.
- **BOOK-011:** Stale availability screen submission forces transaction revalidation; browser state never dictates booking.
- **BOOK-012:** Simulated transaction retry does NOT cause two outbox messages, two audit events, double-charged counts or external HTTP calls.
- **BOOK-013:** Firestore transaction contention exhaustion returns safe retryable conflict; no lost partial writes.
- **BOOK-014:** Doctor booking-mode toggle with future active reservation is blocked; inactive doctor/service is blocked.
- **BOOK-015:** Slot data structure stays within document/index limits with busiest day and doctor capacity test.

### C. Token queue (TOKEN)

- **TOKEN-001:** 100 simultaneous requests allocate unique, strictly increasing token numbers with no duplicates.
- **TOKEN-002:** Failed/rolled-back allocation consumes no durable appointment/token.
- **TOKEN-003:** Cancelled/completed/no-show token number is never reassigned.
- **TOKEN-004:** Concurrent CALL FIRST and COMPLETE NEXT use expected-current identity; cannot skip a waiting entry.
- **TOKEN-005:** Concurrent CLOSE and BOOKING rejects allocation once closed, even with stale client snapshot.
- **TOKEN-006:** Moving token appointment between sessions has deterministic lock order/version protection, correct token reassignment and preserved old history.
- **TOKEN-007:** Token-mode reminder time is queue session start; display public token but not hidden slot capacity.
- **TOKEN-008:** Doctor slot mode change forbidden during active token/slot commitments; correct safe migration path.
- **TOKEN-009:** Session uniqueness by clinic+doctor+local date/range; two clinics with same doctor IDs cannot share sessions.
- **TOKEN-010:** Recover from mid-mutation exception with no orphan queue entry or appointment.

### D. WhatsApp webhook and automation (WEB)

- **WEB-001:** Challenge response validates mode, platform/clinic verify token and exact challenge; bad token forbidden.
- **WEB-002:** Valid POST has exact raw bytes and matching X-Hub-Signature-256; incorrect HMAC, whitespace-mutated body, missing header or huge payload rejected.
- **WEB-003:** One signed provider envelope with multiple events stores deterministic individual event records, not a single body-hash substitute.
- **WEB-004:** Unknown phoneNumberId, disconnected/invalid registration or mismatched connection never routes to wrong clinic.
- **WEB-005:** Two clinics receive same patient E.164 and different phoneNumberIds; separate patient/conversation/booking states.
- **WEB-006:** Old signed replay does not bypass event idempotency or revive disconnected account.
- **WEB-007:** 100 identical webhook deliveries lead to one logical inbound and at most one staged automation reply.
- **WEB-008:** Status callback before outbound ack or duplicate read/delivered updates converge to valid monotonic state.
- **WEB-009:** Failed task creation after successful event write eventually recovers via scheduled sweeper; webhook result is still durable.
- **WEB-010:** Crash before/after event claim, inbound write, transaction commit, task creation and provider call recovers without duplicate action.
- **WEB-011:** HUMAN mode blocks bot; human takeover and resume revalidate current state and entitlement.
- **WEB-012:** Expired WhatsApp interactive payload, stale booking draft, wrong clinic conversation and malformed response cannot mutate booking.
- **WEB-013:** Template name/language/approval, customer service window, unknown interaction, automation pagination and handoff parity tested.
- **WEB-014:** Embedded Signup session state replay, credential validation, WABA subscription failure, 6-digit PIN registration failure and phone status do NOT prematurely set CONNECTED.

### E. Durable outbound / Cloud Tasks / reminder (MSG, TASK, REM)

- **TASK-001:** Task handler rejects anonymous request and forged X-CloudTasks-* headers without valid IAM/OIDC identity/audience.
- **TASK-002:** At-least-once duplicate delivery still produces one logical business effect via authoritative Firestore state/deterministic id.
- **TASK-003:** Empty, tampered, cross-clinic, expired task and unknown generation rejected safely.
- **TASK-004:** Rate limits, queue count, retry max/backoff and backlog monitoring can be tested in staged load.
- **TASK-005:** Appointment created >30 days ahead still receives correctly scheduled reminder when within supported task horizon.
- **MSG-001:** Committed outbound QUEUED/NOT_STARTED but no task is eventually enqueued by sweeper.
- **MSG-002:** Provider known rejection retries or terminates according to mapped error classification, with bounded attempts.
- **MSG-003:** Provider success persists message ID and status without another send on duplicate task delivery.
- **MSG-004:** Chat outbound manual reply obeys Meta customer service window and active subscription.
- **MSG-005:** HTTP timeout after provider may have accepted send goes to UNCERTAIN, never blindly resends.
- **MSG-006:** Stale SENDING lease claimed by second worker cannot lead to second Meta send while original in flight.
- **MSG-007:** Meta callback reconciles uncertain message correctly, including message/appointment link rotation and source audit.
- **MSG-008:** Unknown result replay requires explicitly audited manual operator action; automatic background job must abstain.
- **MSG-009:** Remote accepted but worker killed before local acknowledgement yields UNCERTAIN with correct operator alert.
- **MSG-010:** Recovery after queue outage maintains queued backlog, original idempotent IDs and correct patient message order.
- **REM-001:** Reschedule before send invalidates old generation and enqueues correct new reminder.
- **REM-002:** Cancel/complete/no-show before reminder dispatch never sends inappropriate old reminder.
- **REM-003:** Provider downtime, missing approved template, revoked WhatsApp connection and disabled clinic transition reminder to visible failure/retry state.
- **REM-004:** Scheduler 1-hour outage catches up valid reminders within SLA without duplicate sends.
- **REM-005:** Timezone and daylight saving behavior matches clinic-local intended reminders.
- **REM-006:** Read model/live notification updates never preempt authoritative save.
- **REM-007:** Old appointment portal link is revoked only in correct relation to successful replacement delivery; failure does not strand patient.

### F. Patient portal and OTP (PORT)

- **PORT-001:** Expired, revoked, wrong-clinic or forged grant/token denied.
- **PORT-002:** Portal cookie/session expiration, absolute expiry and activity renewal match policy.
- **PORT-003:** CSRF absent/wrong/mismatched Origin fails; state-changing request requires fresh valid session/step-up where applicable.
- **PORT-004:** OTP verified only against secure HMAC digest; never log/store plaintext or allow timing oracle.
- **PORT-005:** Repeated invalid OTP and repeated OTP issuance hit attempt/cooldown limit, surviving function restarts.
- **PORT-006:** Valid OTP expires after configured policy; delayed/replayed OTP rejected.
- **PORT-007:** Same idempotencyKey + exact digest returns recorded stable result with no second mutation.
- **PORT-008:** Same key + different digest returns 409 conflict, no change.
- **PORT-009:** Two simultaneous intent-consumption requests cannot both commit.
- **PORT-010:** Cancellation/reschedule + concurrent receptionist booking uses doctor/day gate; no overlap.
- **PORT-011:** Token-mode patient reschedule between sessions preserves queue invariants.
- **PORT-012:** Session/grant binding cannot be swapped across appointment or clinic even when UUID/path is guessed.
- **PORT-013:** Approval-template unavailable prevents insecure OTP fallback; errors are privacy-safe.

### G. Plan/payment/deletion/audit (BILL, DEL)

- **BILL-001:** Concurrent payment entry same idempotency key produces exactly one stored payment and subscription advance.
- **BILL-002:** Distinct currencies/precision and billing date boundaries preserve exact totals and grace periods.
- **BILL-003:** Feature dependency, plan version, legacy entitlement mode and subscription downgrade strictly gate actions.
- **BILL-004:** Concurrent staff invite at plan seat limit respects limit; no bypass under contention.
- **DEL-001:** Archived doctor/service/staff/patient/clinic/plan has correct visible state and blockers.
- **DEL-002:** Active appointments and pending outbound messages block risky soft deletion as existing behavior dictates.
- **DEL-003:** Platform-only permanent route checks user status, current password re-auth, confirmation phrase and fresh dependencies.
- **DEL-004:** Password failure, pending dependency or mid-purge exception makes no unauthorized irreversible transition.
- **DEL-005:** Large clinic purge spans multiple batches with checkpoint resume and predictable audit retention. No timeout “success” when incomplete.
- **DEL-006:** Restore after archive preserves uniqueness claims, relationships and appointment visibility.
- **DEL-007:** Provider status callback after message purge uses purged reference tombstone, without recreating patient/message data.
- **DEL-008:** Audits survive as legally/operationally required, while personal content is removed according to retention policy.
- **DEL-009:** Cross-clinic IDs/permissions cannot purge or restore another clinic.
- **DEL-010:** Duplicate delete-task invocation is idempotent; purging already purged never touches a new/reused ID.
- **DEL-011:** Restore/recreate and new booking concurrent with deletion respects dependency fence.

### H. Frontend, deploy, operational costs (UI, OPS)

- **UI-001:** Admin App Hosting deployment builds from monorepo root and correct workspace, locked pnpm and Node versions. Next SSR, assets, image/CSP/security headers and MUI hydration verified.
- **UI-002:** Existing Playwright responsive views, appointment, doctor/service, Inbox, platform/billing, settings and patient portal flows pass.
- **UI-003:** Login/refresh/clinic switching/logout does not leak Firestore listeners or caches; no cross-clinic residual patient data.
- **UI-004:** Real-time Inbox initial load, pagination, message ordering, status/read receipt updates and human handoff match old SSE UX.
- **UI-005:** Network disconnected/reconnected and stale listener state is handled safely without permitting offline authoritative writes.
- **OPS-001:** Backup/export job tested to an isolated project, restore document counts/hashes and Firebase Auth identity mappings; indexes/rules restored.
- **OPS-002:** Manual/automated reconciliation after 1h webhook/task outage produces no duplicates, and backlog drains to threshold.
- **OPS-003:** Logs/metrics/alerts for webhook failures, task age, uncertain outbound, reminder lateness, auth denies, spent quota and backup age.
- **OPS-004:** Staging IAM least privilege, production and test secrets separated, no preview public task handler access.
- **OPS-005:** Firestore indexes support all required queries; no unbounded collection scan in interactive route; billed listener reads measured.
- **OPS-006:** Load/cost simulation for 1, 10, 50, 100 clinics and burst peak; project costs compared to managed SQL. Include Meta excluded or separately estimated.
- **OPS-007:** Budget alerts set; where eligible, service spend cap tested; limits on max instances, task rate and payload size enforced.
- **OPS-008:** Restore/cutback can disable new sends, leave original main deployment operable and avoid dual-writer races.
- **OPS-009:** Backout after cutover includes post-cutover data reconciliation and explicit notification effect history; cannot simply point DNS at stale SQL and claim recovered.

## 4. Release gates and required evidence

| Gate | Target                 | Evidence required                                                                                                  |
| ---- | ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| G0   | Baseline and inventory | Main SHA, 41-model checklist, SQL migration analysis, endpoint export, legacy CI baseline with known gaps          |
| G1   | Architecture spike     | 100-way booking/queue contention evidence, Cloud Tasks outage/uncertain scenario, written A/B architecture signoff |
| G2   | Project/IAM            | Dev/staging isolation, no secrets in repository, default-deny rules, reproducible build and rollback               |
| G3   | Data/Auth parity       | All model constraints + clinic/role/plan auth and Firestore Rules tests                                            |
| G4   | Appointments           | BOOK/TOKEN suites plus deterministic contract parity against baseline                                              |
| G5   | WhatsApp               | WEB/MSG/TASK/REM suites with staging Meta test number and provider adapter                                         |
| G6   | SaaS/portal/delete     | PORT/BILL/DEL suites, least privilege, backup/restore drill                                                        |
| G7   | Browser+ops            | UI/OPS suites, staging environment telemetry, cost budget and issue triage                                         |
| G8   | Go-live                | Formal human approval, Meta callback plan, rollback rehearsal, P0/P1 count zero                                    |

**Each gate result must contain:** full git SHA, artifact/release ID, Firebase project and region, test command and CI URL, fixture ID, observed result vs expected, failure count, owner/reviewer, date, rollback artifact reference and remaining risks.

## 5. Cutover/rollback checklist (no automatic cutover)

### Before

1. Preserve main production/legacy code and infrastructure. Inventory source/target data; capture privacy-safe encrypted backup; test restore.
2. Authorize new Firebase staging billing with spending controls. Build App Hosting and Functions independently. Verify regions, DNS, TLS/CORS/CSP, Meta callback route, health and task IAM.
3. Execute migration rehearsal on synthetic snapshot. Build index and Rules **before** enabling frontend direct listeners. Validate every model count/hash and all reference claims.
4. Run end-to-end WhatsApp test: Embedded Signup, signed webhook, booking, confirmation, inbox, reminder, portal verification, token mode and handoff. Verify webhook subscription/phone registration.
5. Freeze writes to old system during final delta export. Block old and new outbound dispatchers from simultaneously sending Meta messages. Log cutover point, last seen webhook event IDs, outbox and auth state.
6. Verify new target ownership of phone_number_id and callbacks. Reconcile any outstanding uncertain sends **without** auto re-sending them. Record go/no-go.

### During

1. Switch approved DNS and Meta callback exactly once; maintain rollback capability. Check health, webhook signature and task path end-to-end.
2. Activate one authoritative worker/task path at a time; no two live systems with the same phone/account and independent outboxes.
3. Track new appointment create/cancel/reschedule, queue allocate, human reply, Meta sent/delivered/read, reminders and portal verification.
4. Stay within pilot cohort and monitor errors/cost/security continuously; disable preview triggers appropriately.

### Rollback

1. Stop new booking and outbound dispatch; preserve a timestamped log of post-cutover state and external side effects.
2. Reconcile new-only appointments/events/payments/messages into old system with unique IDs and independent verification. **Never** roll back merely by DNS if writes occurred.
3. Mark UNCERTAIN messages and reconcile against Meta IDs/statuses before reactivating old dispatcher. Do not resend ambiguous messages.
4. Restore old callback/DNS and handler routing, start legacy workers only after ownership/queue reconciliation and documented operator approval.
5. Verify all P0 scenarios and last acknowledged webhook/message identifiers; publish incident record and rollback reasons.

## 6. Rules and environment hardening examples (design requirements, not production-ready config)

- Frontend collection listeners: deny by default; grant only least-privileged, read-only per-clinic projections with live member lookup/role and permitted plan state. No client mutation for `appointments`, `whatsappConnections`, `payments`, `outbox`, `portalSessions` or `auditLogs`.
- Backend writes: credentialed server Firebase Admin SDK bypasses Rules, so validate auth+clinic membership+entitlement, use atomic business transactions and generate audit/outbox within same transaction.
- Provider webhooks: public receive only for Meta signed route, byte-for-byte HMAC verify before parse/side effects. Task endpoints must be private and verify Google service account OIDC.
- Use Secret Manager injection, not plaintext .env in preview, not NEXT_PUBLIC_* for secrets.
- Application logs must redact entire provider headers, raw payloads, OTP, patient full numbers and patient portal link tokens.
- Scheduled sweepers should paginate and checkpoint large backlog; lock/lease via version not process memory.
- Emulator CI must use demo projects and must not resolve live production Firebase project via default credentials.

## 7. Final interpretation of “no bugs”

No development plan can guarantee an implementation without defects. The enforceable standard for this migration is: **no unreviewed unsafe behavior, full documented parity, adversarial race/permission/retry tests, staging-based verification, staged rollout and reversible operations.** If Firestore cannot meet this standard for our booking/domain workload, stop full rewrite and retain PostgreSQL on managed Google Cloud instead of shipping a dangerous approximation.

See [master development plan](./FIREBASE_MIGRATION_MASTER_PLAN.md) and [41-model parity matrix](./FIREBASE_PARITY_MATRIX.md).
