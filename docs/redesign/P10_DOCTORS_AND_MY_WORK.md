# Secure UI Redesign — P10 Doctors and My Work

## Outcome

The Doctors directory keeps server-derived readiness, status, specialization,
assigned-service count and schedule mode in searchable, responsive cards. The
single Add Doctor action retains the existing service, specialization and
clinic-hours validation.

Doctor detail now exposes five precise tabs: Overview, Working hours, Services,
Date exceptions and Advanced. Each tab has roving Arrow/Left/Right/Home/End
keyboard behavior, `aria-controls`/`aria-labelledby`, one active tab stop and a
labelled tab panel. Working hours and date exceptions no longer share one vague
Availability surface. Dirty tab changes and drawer close use an accessible
confirmation dialog rather than a browser-native prompt.

My Work remains a Doctor-only, server-scoped workspace. It uses `/doctor/me`
routes, filters appointments through the linked Doctor identity, keeps queue
transitions on Doctor-scoped endpoints, and adds phone-native appointment and
patient cards without exposing clinical-record fields.

## Preserved authority

- Doctor readiness remains server-authored; the UI does not infer bookability.
- Schedule mode, weekly periods, recurring breaks and date exceptions retain
  their existing validation and persistence endpoints.
- Doctor self-access never sends a client-selected Doctor ID.
- Plan features continue to remove unavailable Doctor destinations.

## Verification

- Focused Admin tests cover readiness, seven-day/range/break validation,
  specialization state, Doctor self-scope, queue routing, five-tab keyboard
  behavior and accessible dirty close.
- Deterministic Chromium covers the Doctor directory/detail working-hours view
  and a role-scoped My Work tablet view with screenshots and axe.
- Existing API schedule and Doctor-identity integration suites remain the
  authority for tenant scope, linked identity and persistence.
