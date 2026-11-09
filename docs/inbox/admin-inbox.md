# Admin WhatsApp Inbox

WP-020 adds a real-data shared inbox for clinic staff. Every API query is scoped with the clinic context derived from the authenticated membership; conversation IDs, patient IDs, assignees, and message IDs never establish authorization by themselves.

## API surface

- `GET /api/v1/conversations` lists recent conversations and supports patient/number search, BOT/HUMAN mode, status, and handoff-queue filters. `limit` defaults to 100 and is capped at 100; pass the last returned conversation ID as `cursor` to load the next page.
- `GET /api/v1/conversations/assignees` lists active users who are active members of the current clinic.
- `GET /api/v1/conversations/:id` returns patient, assignment, unread, mode, last-message, and nearest upcoming appointment context.
- `GET /api/v1/conversations/:id/messages` returns the latest clinic-scoped messages in chronological display order.
- `GET /api/v1/conversations/:id/templates` returns only active, approved, zero-parameter Meta utility templates owned by the current clinic.
- `POST /api/v1/conversations/:id/read` clears unread state.
- `POST /api/v1/conversations/:id/assign` validates the selected active clinic membership and audits the change.
- `POST /api/v1/conversations/:id/template-messages` queues one of the eligible clinic templates after revalidating the conversation, HUMAN mode, template ownership, approval status, category, and parameter safety server-side.
- The WP-019 handoff, manual-message, and resume endpoints remain the only write paths for conversation ownership and replies.

## Live updates

`GET /api/v1/conversations/events` is an authenticated server-sent-event stream protected by `CONVERSATION_READ` and the normal clinic context guard. The application event service filters every subscription by clinic before emitting conversation or delivery-status updates. Initial connection and 25-second heartbeats keep the stream observable without exposing another clinic's identifiers.

Inbound webhook completion, message delivery changes, assignments, read operations, handoff/resume, and manual sends publish only after the persisted mutation. The admin client reconnects after transient stream failure and refreshes the affected real-data views.

Live refresh is non-blocking: an already loaded conversation and conversation list remain visible while replacement data is fetched. The loading state is used only for the first load or when staff selects a different conversation.

## Admin experience

The Inbox navigation renders explicit loading, empty, error, retry, and **Load more** states. Staff can search and filter conversations, inspect chronological provider statuses, see failed deliveries, assign a teammate, review the nearest upcoming appointment, take over or resume automation, and send a manual reply only in HUMAN mode. The **Needs staff** filter returns only conversations awaiting takeover; already claimed conversations remain under staff handling instead of reappearing in that queue. The responsive layout collapses the list and thread vertically on narrow screens.

The reply area always presents one next action:

- in BOT mode, **Pause bot & reply** explains that automation is still handling the patient;
- in HUMAN mode while the 24-hour window is open, the normal text composer is visible with **Return to bot**; and
- in HUMAN mode after the window closes, the text composer is replaced by an approved-message selector. After the patient replies, Meta opens the normal reply window again.

The closed-window selector intentionally excludes reminder templates with placeholders. Those templates require appointment data and remain system-triggered. Staff can manually send only static, approved utility messages, preventing incorrect patient/doctor/date values from being entered in the Inbox.

On desktop the Inbox owns exactly the viewport below the top bar. The browser page does not grow with message history; the conversation list and message thread scroll independently, the reply composer remains visible, and the internal message pane is pinned to the newest message whenever a conversation opens or receives a new message. On smaller screens normal document scrolling is restored for the stacked layout.

The inbox deliberately displays appointment and communication context only. It does not introduce symptoms, diagnosis, notes, prescriptions, reports, or any EMR fields.
