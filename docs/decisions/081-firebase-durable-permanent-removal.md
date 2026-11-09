# ADR 081 — Password-confirmed durable permanent removal

Status: accepted; local verification is recorded in `docs/IMPLEMENTATION_STATUS.md`.

Preserve PostgreSQL. Require current Platform Owner authority, current password
verification and DELETE PERMANENTLY confirmation. Recheck the password version,
preview blockers and scope in the conditional acceptance commit. Reserve the
archived target with a private purge marker, immutable request claim and durable
job. New writes/restore/assignments must respect that marker. Retain audits and
only the minimal opaque provider/message markers needed to suppress late replay.

The worker removes the owned graph in bounded conditional batches with a durable
lease and visible progress/failure state. Authorized acceptance is the irreversible
decision; cleanup can finish after that session expires. Concurrent callers reuse
the same target claim. Passwords are never stored in jobs or audits. Retried
requests can drive an existing job. Return the retained 201 result only after
cleanup completes; long requests return an explicit in-progress error with a
native progress URL while durable recovery continues. Never report partial purge
as completed.

While a patient is being removed, a scoped contact gate suppresses new work for
that contact. Each deleted message leaves app/phone/provider or message-ID hashes
with no recipient phone/name/body. Signed duplicate inbound and delivery events
are ignored from those markers before normal ownership resolution, including
after connection replacement. Remove contact gates with the final patient change.
Clinic removal preserves a minimal inactive root and operational audit namespace,
releases only owned claims, and must not delete shared user/account identities or
immutable payments. Validate same-clinic ownership before each graph mutation.

The new progress API is required to make interrupted/failed cleanup visible. Cloud
timer/IAM/live provider acceptance remains separate from local implementation.
