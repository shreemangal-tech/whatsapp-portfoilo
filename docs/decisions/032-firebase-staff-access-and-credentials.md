# ADR 032 — Firebase staff access and credentials

Status: implemented and verified locally; cloud acceptance pending.

Preserve Team list/create/update/deactivate, permissions and temporary-password
reset contracts. Every operation derives clinic access from the authenticated
actor, applies current plan permissions, and fences clinic/member/user/session
state in one conditional commit. Membership IDs are resolved only inside the
verified clinic. OWNER memberships remain protected and ADMIN creation is retired.

Receptionist creation may link an existing email identity without overwriting its
credentials or name. Doctor logins require an existing active unlinked profile
in the same clinic; link, identity claim and membership are atomic. Disabled
access retains Doctor history/linkage. Cross-clinic/global/Owner credentials
cannot be reset from one clinic's Team settings.

Use the retained public DISABLED status for new staff changes. Accept the earlier
native INACTIVE representation as a read-compatible alias; active checks still
require exactly ACTIVE. No destructive status rewrite is needed.

Align initial staff passwords to the existing 128-character login/change/reset
maximum. The previous 200-character creation limit could create an account that
could not sign in. This is a validation repair shared with the SQL backend, not a
change to password hashing or existing stored credentials.

Firebase Auth cannot join Firestore commits. Persist a UID identity provisioning
job with the new user; SDK creation occurs outside retries. Leased retry and a
scheduled recovery sweep preserve saved staff during provider outage. Only return
creation success after identity provisioning is verified; otherwise report an
explicit retryable saved-state error. Password reset can retry failed identity
setup. Never persist/audit plaintext passwords or delete profiles during recovery.

Reuse shared permission and Argon2 rules, current entitlement/seat guards and
clinic query gates. All actor/target/doctor references and old credential versions
are revalidated server-side. Staff and Doctor-login operations are verified locally;
cloud acceptance remains pending. Local evidence includes the 55-case native suite,
11 staff cases, 87 contracts tests, 154 retained API unit tests, strict workspace
checks and a real Functions staff-identity trigger smoke. Doctor catalog and
self-service resource controllers remain separate unfinished work.
