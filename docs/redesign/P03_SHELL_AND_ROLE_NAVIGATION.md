# Secure UI Redesign — P03 Shell and Role Navigation

## Outcome

P03 replaces the legacy wide-sidebar/mobile-scroll shell with a responsive, task-first application frame while preserving the existing permission, entitlement and tenant boundaries. No navigation item is inferred on the client beyond the destinations already allowed by the authenticated membership, server-returned permissions and effective plan entitlement.

## Responsive shell

- **Desktop, above 1100px:** 256px grouped navigation, restrained active state, sticky clinic/user top bar and full destination labels.
- **Tablet, 768–1100px:** 80px sticky navigation rail with accessible names and native title hints; the content workspace retains the remaining width.
- **Phone, below 768px:** four primary permitted destinations plus an accessible More menu for every remaining permitted destination. Labels are 12px, controls are at least 44px and the shell does not depend on horizontal navigation scrolling.
- **Platform Owner:** the same responsive frame retains a visually and semantically separate Platform context. Opening a clinic never changes the server-derived permission boundary.

## Navigation and action contract

| Control                | Existing authority/action preserved                                                  | P03 presentation behavior                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Destination button     | `viewAllowedForAccess` from membership role, server permissions and plan entitlement | One destination model feeds desktop, tablet and phone; unauthorized items are never rendered.                  |
| Clinic selector        | Membership-derived clinic IDs; `/tenancy/context` resolves effective access          | Sticky top-bar selector; dirty forms require explicit discard before switching.                                |
| Platform “All clinics” | Platform Owner check and existing selected-clinic reset                              | Returns to the Platform directory through the same guarded navigation path.                                    |
| Sign out               | Existing `/auth/logout` request and local session cleanup                            | Remains in the user area and is guarded when the active workspace is dirty.                                    |
| URL/deep link          | Existing `?view=` state and `popstate` listener                                      | Authorized deep links survive authentication; invalid destinations fall back with `replaceState`.              |
| Browser Back/Forward   | Existing view validation                                                             | Dirty state restores the current URL, asks for confirmation and only commits history navigation after discard. |

## Unified URL behavior

Initial/default corrections use `replaceState`, deliberate destination changes use `pushState`, and Back/Forward applies an already-authorized history target without creating an extra entry. When the current workspace is dirty, the shell temporarily restores the current entry and presents the existing shared confirmation dialog. Cancel preserves both the URL and form; Discard completes the original history move.

The pre-context deep-link check no longer rejects a valid Owner/Receptionist destination merely because permissions have not loaded yet. The shell holds the requested non-platform destination during context loading, then either renders it after server validation or atomically replaces it with the first allowed destination.

## Accessibility and responsive evidence

- Desktop navigation and phone navigation never coexist visibly at the same breakpoint.
- The tablet icon rail retains accessible button names.
- The phone More trigger exposes expanded/controlled state, moves focus into the menu and closes on Escape.
- Active destinations use text/icon plus `aria-current`; state is not encoded by colour alone.
- P01’s serious/critical axe gate remains exception-free at desktop, tablet and phone widths.
- Deterministic screenshots are attached for the desktop shell, tablet rail, phone primary bar and open More menu.

## Verification

- Admin lint: pass
- Admin typecheck: pass
- Admin unit: pass — 38 files, 139 tests
- Admin Chromium: pass — 11 deterministic tests, 1 guarded local baseline capture skipped
- Role matrix: Owner, Receptionist, Doctor and Platform Owner pass
- URL matrix: direct deep link, push navigation, Back/Forward and dirty Back pass
- Responsive matrix: 375px phone, 900px tablet and 1440px desktop pass
- Serious/critical axe exceptions: none
- Admin production build: pass
- Focused formatting and diff check: pass

## P03 exit decision

- Desktop shell and top bar: complete
- Tablet navigation rail: complete
- Phone four-plus-More navigation: complete
- Clinic switch and Platform context presentation: complete
- Unified URL/deep-link/history behavior: complete
- Dirty navigation guard, including browser history: complete
- Role and access matrix: complete
- Domain/API/database changes: none

P04 is next: migrate booking and appointment-detail surfaces to the shared modal foundation and implement the accessible patient combobox without changing slot, queue, validation or submission contracts.
