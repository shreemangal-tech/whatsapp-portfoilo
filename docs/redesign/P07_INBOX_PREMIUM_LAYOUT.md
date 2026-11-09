# Secure UI Redesign — P07 Inbox Premium Layout

## Outcome

The production Inbox now presents one responsive list/thread workflow with a
compact receptionist hierarchy: searchable conversations, operational filters,
unread and handoff state, assignment, appointment context, message history,
and the policy-correct composer remain visible without duplicating domain rules.

On phones, selecting a conversation replaces the list with the thread and a
real Back control restores the list. The thread uses the dynamic viewport and
safe-area padding so the reply/template composer remains reachable when the
software keyboard changes the visible height.

## Preserved authority

- Search, handoff-only and bot-mode filters stay server-backed.
- Human takeover, resume, assignment, manual reply and template sends use the
  existing tenant-scoped endpoints and server messaging-window policy.
- Earlier history uses P06's `(createdAt, id)` cursor and de-duplicates the
  boundary record.
- Live reconnect uses bounded backoff, exposes retry state, and never invents
  messages while disconnected.

## Verification

- Inbox runtime regression: pass — composite history, filter queries, stable
  selection, handoff hierarchy, scroll threshold and reconnect backoff.
- Conversation PostgreSQL integration: pass — list/search, handoff/resume,
  assignment, reply/template enforcement, isolation and cursor boundaries.
- Admin Chromium responsive/axe safety net: pass.
