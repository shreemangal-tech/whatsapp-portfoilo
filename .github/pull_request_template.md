## Summary

Describe the user-visible and operational outcome. Link the work package or issue.

## Risk review

- [ ] Tenant-owned reads and writes are clinic scoped; guessed cross-clinic IDs are tested where applicable.
- [ ] Appointment, scheduling, token-queue, automation, WhatsApp, contracts, or database changes preserve server-authoritative validation and stable error codes.
- [ ] Any migration is additive or has a reviewed, production-safe data transition and rollback plan.
- [ ] API and shared-contract compatibility was reviewed.
- [ ] Queue/webhook work remains idempotent and restart-safe.
- [ ] Secrets and patient message content are absent from source, logs, screenshots, and fixtures.

## Verification

- [ ] Formatting
- [ ] Lint
- [ ] Typecheck
- [ ] Unit tests
- [ ] Integration tests
- [ ] E2E tests for affected critical journeys
- [ ] Production builds
- [ ] Migration verification when applicable
- [ ] CI `validate` check is green on the final head

## UI evidence

For substantial Admin changes, attach sanitized desktop/mobile screenshots and record loading, empty, error, accessibility, and clinic-switching checks. Write `not applicable` when no UI changed.

## Release evidence

CI is not production verification. If this pull request was deployed, link the separate release record containing the deployed Git SHA, immutable image tags, migration result, readiness/worker/dependency health, and controlled Meta inbound/outbound/booking smoke evidence. Otherwise state `not deployed`.
