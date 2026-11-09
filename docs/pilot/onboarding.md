# Pilot clinic onboarding

1. Name the clinic owner, reception leads, technical operator, privacy contact, support hours, and go-live/rollback decision owners.
2. Complete contracts/privacy review for the target jurisdiction and confirm V1 is appointment/communication operations—not an EMR.
3. Provision production tenant and users through controlled onboarding; require unique credentials and least-privilege roles.
4. Enter clinic identity, timezone, address, contact details, hours, lead time, booking horizon, and reminder policy.
5. Enter and staff-verify doctors, services, fees, durations, associations, weekly schedules, breaks, leave, and custom dates.
6. Complete Meta onboarding with clinic-owned assets and secrets, approved templates, and consented test recipients.
7. Run the automated pilot suite, restore drill, release checklist, and every live/manual item in `manual-checklist.md`.
8. Train reception staff on inbox handoff, bot resume, appointment actions, failure visibility/replay escalation, and the privacy boundary.
9. Begin with one clinic and one worker, monitor closely, capture workflow feedback, and fix release blockers before adding features or tenants.

Never import production behavior from demo/seed records. Use an approved migration/import process with validation and audit if existing operational contacts or appointments must be onboarded.
