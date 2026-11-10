# Admin and client audit remediation — 11 November 2026

Source: `codex/admin-client-audit-20261111`, `ADMIN_CLIENT_MODULE_REPORT_2026-11-11.md`.

## Phases and defect register

| Finding | Phase | Code change | Acceptance intent |
| --- | --- | --- | --- |
| F01 | 1 | Bootstrapped Platform Owner can request a one-time password reset using their account email. The token is consumed atomically; success verifies email possession, revokes existing sessions and is audited. | Recover platform access without creating a new privileged account. |
| F02 | 1 | Registration and resend return truthful, non-enumerating language with a resend path when email is absent. Delivery failures continue to be recorded by the existing mail service. | Never promise delivery when the provider returned `FAILED`; do not disclose account existence. |
| F03 | 1 | Provider provisioning reuses an already verified, active, unassigned account under account lock. Assigned, pending, disabled, or privileged accounts are refused. Reused accounts receive `NOT_REQUIRED` activation status. | Avoid duplicate-user signup conflicts without replacing an existing password. |
| F04/F05 | 1 | Server assigns random-suffixed ASCII-safe business slugs; a Hindi-only name falls back to `business-<random>`. The submitted name is retained unchanged. | Equal/non-Latin business names can be provisioned independently. |
| F08 | 2 | Future confirmed reservations are checked against the proposed calendar (working hours, closures, type/duration, timezone and buffer safety). Unrelated edits are allowed. | Do not block harmless changes or invalidate confirmed meetings. |
| F09 | 2 | Owner inquiry changes and booking policy edits take a tenant lock and write actor-attributed before/after audit records in the same database transaction. | Trace owner changes to a user and tenant. |
| F06 | 3 | Portfolio provider navigation, directory, lifecycle actions and labels say *Business*, filter to business workspaces and exclude legacy patient/doctor deleted-record controls. | Do not present a clinic dashboard to portfolio customers. |
| F07 | 3 | Portfolio mode hides legacy plans and billing editors (and deep-link entry), which currently expose doctor/receptionist/token-queue entitlements. Legacy clinic mode remains unchanged. | Do not sell a healthcare plan as a general-business subscription. |

## Scope limits and operational gates

- The existing signed WhatsApp webhook, provider messaging, meeting notifications and template flow were intentionally not rewritten.
- Existing *clinic* mode retains its legacy admin plans, billing and clinic labels; portfolio mode is business-only.
- A new portfolio-specific billing/entitlement catalogue requires an explicit commercial decision about metering, features and pricing (Q05). The legacy editor is hidden pending that decision; **business plans are not silently mapped to doctor/receptionist limits**.
- Q01–Q04 are unresolved policy questions in the source report. No guesses were made about suspended-workspace access, lead-stage rules, manual payment workflow, or replay privileges.
- Unit/regression cases have been **written but not executed**, as requested. No build, lint, GitHub Action, migration, deployment, mail delivery, live WhatsApp send, or Meta-template verification was run.
- Before release, an authorized operator must review the diff, run the test/build suite, exercise real sender and owner recovery emails, and verify WhatsApp flows against an approved Meta test number. No guarantee of zero defects is possible without those checks.
