# Secure UI Redesign — P05 Appointments Workbench

## Outcome

P05 completes the appointments workbench and detail-state refinement without
changing appointment dates, timezone conversion, transition endpoints, or
token-queue authority. Day, week, and upcoming views share one extracted
presentation module, while the page retains query, tenant, mutation, and live
queue orchestration.

## Workbench behavior

- Day view keeps active Doctor columns and preserves explicitly selected
  inactive Doctors for historical review.
- Week view groups records by the appointment's display start in the clinic
  timezone.
- Upcoming view remains a semantic table on desktop and readable cards on
  phone, with keyboard Enter/Space row activation.
- Date navigation, direct date input, Doctor, status, patient/reference search,
  refresh, and cursor pagination retain the existing server query contract.
- Fixed-time and token-queue labels remain visibly distinct in every view.

## Appointment detail states

One centralized action policy now maps each authoritative state to the only
permitted detail actions:

| State / mode                                  | Primary action | More actions                           |
| --------------------------------------------- | -------------- | -------------------------------------- |
| Fixed-time held                               | Confirm        | Reschedule, cancel                     |
| Fixed-time confirmed                          | Complete       | Reschedule, no-show, cancel            |
| Fixed-time completed/cancelled/no-show        | None           | None                                   |
| Token waiting                                 | None           | Cancel; live progress remains in queue |
| Token current/finalized or missing queue data | None           | None                                   |

Final states have explicit explanatory detail copy, including a recorded
cancellation reason. Queue records keep their session/token presentation and
fail closed when queue data is missing. Notification readiness and replacement
link behavior remain unchanged.

The More menu now exposes menu semantics, moves focus to its first item, closes
on Escape without closing the parent detail drawer, and restores focus to its
trigger. Action confirmation uses the shared modal surface; pending close
buttons are disabled.

## Structure

`appointment-workbench.tsx` owns the Day, Week, and Upcoming presentations.
`appointments-page-v2.tsx` continues to own API/query orchestration, booking,
detail mutations, rescheduling, notification state, and token-queue entry.
This separates dense presentation from stateful domain integration without
duplicating business rules.

## Verification

- Admin unit: pass — 38 files, 147 tests
- Detail action matrix: all five fixed-time states plus waiting/current token states
- Admin Chromium: pass — 16 deterministic tests, 1 guarded baseline capture skipped
- P05 browser acceptance: day/upcoming/week, date change, all status labels,
  keyboard row open, held confirmation, menu Escape/focus, finalized cancelled
  phone detail, desktop/phone screenshots, and axe
- Admin production build: pass
- Domain/API/database changes: none

P06 follows with the separately scoped inbox composite-cursor correctness fix.
