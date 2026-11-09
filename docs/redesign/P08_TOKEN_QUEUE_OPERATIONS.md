# Secure UI Redesign — P08 Token Queue Operations

## Outcome

The queue panel keeps session controls, the authoritative current token,
waiting count, next token, transitions and roster in one responsive operational
surface. Empty dates explain how to recover and session switching always loads
the selected session snapshot.

Stale transitions no longer replace the queue with a terminal error screen.
The conflict is announced, controls remain visible, and the client reloads the
authoritative snapshot before staff can continue. Complete/no-show requests
still send `expectedCurrentEntryId`; the server remains responsible for locked
transition and concurrency enforcement.

## Verification

- Queue component regression: pass — empty date, multi-session switch and stale
  transition refresh.
- Token queue PostgreSQL integration: pass — 3 domain scenarios, including
  concurrent allocation/transition protection.
- Existing appointment action-policy coverage remains green for fixed-time and
  token-queue separation.
- Admin responsive safety net and production build: pass.
