# Secure UI Redesign — P04 Booking Correctness and UI

## Outcome

P04 turns reception booking into a focused five-step flow—Patient, Service,
Doctor, real availability, and Review—without changing appointment, patient,
availability, or token-queue API contracts. Fixed-time appointments continue to
submit an exact `startAt`; token-queue appointments continue to submit a queue
session and receive a token rather than an apparent appointment time.

## Preserved booking contract

| Step         | UI behavior                                                           | Existing authority and server behavior preserved                                        |
| ------------ | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Patient      | Accessible search combobox or compact inline creation                 | Clinic-scoped patient search/create; returned IDs are used only after server validation |
| Service      | Active service selection with a clear no-services state               | Existing service catalog and active Doctor assignments                                  |
| Doctor       | Only active Doctors assigned to the selected service                  | Existing `TIME_SLOT` / `TOKEN_QUEUE` booking mode is authoritative                      |
| Availability | Exact slots or public queue sessions, with loading/error/empty states | Existing availability endpoints and fresh server-side validation                        |
| Review       | Patient, service, Doctor and mode-correct date/session summary        | Existing appointment or token-booking submission endpoint                               |

The UI never converts a queue session into a fixed time. The review explicitly
labels a token-queue session, and the final action is separate from step
progression so advancing to Review cannot accidentally submit the form.

## Modal and keyboard behavior

- Booking, appointment details, and rescheduling now use the shared modal
  surface.
- The surface exposes dialog semantics, locks body scrolling, makes background
  content inert, traps Tab and Shift+Tab, closes on Escape, and restores focus.
- Focus is captured before descendant `autoFocus` runs, including nested dirty
  close confirmation.
- Dirty booking state requires explicit discard; pending patient creation or
  appointment submission cannot be dismissed.
- Patient search implements combobox/listbox/option semantics with active option,
  Arrow Up/Down, Enter selection, Escape dismissal, loading, error, and empty
  results.

## Responsive behavior

Desktop uses a wider guided sheet with one visible step and a stable footer.
At phone width the booking and appointment-detail surfaces fill the viewport,
respect the safe-area footer, keep one primary action, and render availability
choices in a two-column touch-friendly grid.

## Regression coverage

Deterministic Chromium scenarios cover:

- existing-patient fixed-time booking with keyboard combobox selection;
- new-patient token-queue booking at 375px;
- slow submission with the final action disabled and labelled as pending;
- stale fixed-time conflict with the review and error retained;
- empty availability with progression disabled;
- dirty Escape close, keep-editing, discard, and opener focus restoration;
- serious/critical axe checks and desktop/phone review screenshots.

Shared modal unit coverage verifies modal semantics, background inertness, body
scroll lock, Escape, focus restoration, and forward/reverse focus trapping.

## Verification

- Admin lint: pass
- Playwright fixture lint: pass
- Admin typecheck: pass
- Admin unit: pass — 38 files, 139 tests
- Admin Chromium: pass — 15 deterministic tests, 1 guarded local baseline capture skipped
- P04 Chromium matrix: pass — 4 scenarios
- Serious/critical axe exceptions: none
- Admin production build: pass
- Domain/API/database changes: none

## P04 exit decision

- Shared accessible booking/detail/reschedule modal foundation: complete
- Guided Patient → Service → Doctor → Availability → Review flow: complete
- Existing and inline-created patient paths: complete
- Fixed-time and token-queue mode distinction: complete
- Loading, empty, stale conflict, and pending states: complete
- Keyboard and 375px phone acceptance: complete

P05 is next: refine the appointments workbench, filters, calendar/list views,
appointment state presentation, and split the large presentation component
without changing appointment actions or date semantics.
