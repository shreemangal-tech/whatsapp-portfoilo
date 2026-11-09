# ADR 028 — Fresh Firebase Platform Owner bootstrap

Status: implemented locally; production deployment remains pending.

Retain POST `/api/v1/platform/bootstrap`, its setup-secret header and shared
input/response contracts. It returns 201 and requires an explicitly configured
secret of at least 32 characters. Missing configuration disables the route.
Use constant-time comparison; never log the secret or password. Fresh setup
creates only the operator-supplied account, with no sample clinics or seed users.

Firestore and Firebase Auth cannot participate in one atomic transaction.
Reserve the singleton `system/platformBootstrap`, hashed email uniqueness claim
and inaccessible pending application user atomically. Create the Firebase identity
outside retry callbacks, then atomically activate the profile and append a platform
audit event. Before reserving, reject an existing server-owned Platform Owner.
All future Platform Owner provisioning must respect this singleton gate.

Provider failure leaves a durable PENDING setup that cannot authenticate. The
same secret and normalized input resume its stable UID. A keyed fingerprint
matches retries without storing the plaintext password or setup secret. Different
inputs cannot steal or overwrite pending setup. Already-active setup returns the
retained conflict code. Recovery after changing the setup secret requires an
explicit operator repair; it must not silently reset an account.

Initial operator credentials follow the legacy bootstrap behavior. The Firebase
identity does not contain a separate Firebase password; the shared server Argon2
bridge remains authoritative. No public claims grant Platform Owner privileges.
Deployment must bind the setup secret through Secret Manager, verify IAM and
remove/rotate the setup secret after successful commissioning.
