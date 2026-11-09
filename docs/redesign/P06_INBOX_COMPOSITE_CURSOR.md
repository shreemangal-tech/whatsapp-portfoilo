# Secure UI Redesign — P06 Inbox Composite Cursor

## Outcome

P06 fixes the confirmed inbox history boundary defect. Message history is
ordered by descending `(createdAt, id)`, and older-page requests now carry the
same two-part boundary. Messages that share an exact timestamp with the oldest
rendered record can no longer fall between pages.

## Cursor contract

The older-message request uses both fields or neither:

- `before`: ISO timestamp of the oldest currently rendered message;
- `beforeId`: UUID of that same message.

The API rejects a partial cursor. With a complete cursor it returns records
where `createdAt` is earlier, or where `createdAt` is equal and `id` is lower,
matching the existing descending database ordering. Responses remain oldest to
newest for direct insertion into the conversation timeline.

The Admin builds the paired cursor from the oldest rendered message and
prepends unique older records. It retains the existing 200-message page size,
loading/error behavior, tenant header, selection stability, and live refresh
logic.

## Security and tenancy

- Conversation existence is still resolved with both `clinicId` and
  `conversationId` before any message query.
- The cursor contains no patient content or cross-tenant identifier beyond the
  already visible message boundary ID.
- No client-supplied clinic ID is used for authorization.
- No schema migration or production data rewrite is required.

## Verification

- Admin cursor/merge unit coverage: pass
- Existing Admin inbox runtime/live-thread unit coverage: pass
- API lint and typecheck: pass
- API unit: pass — 37 files, 144 tests
- Focused PostgreSQL integration: pass — 8 tests
- Equal-timestamp collision test: five records across a two-record page
  boundary are returned exactly once; a timestamp-only partial cursor is
  rejected
- Existing handoff, manual reply, tenant isolation, messaging-window,
  templates, thread context, assignment, and unread-state integration tests:
  pass

P07 is next: the inbox premium layout and mobile list-to-thread interaction.
