# ADR-011: Redis-backed SSE transport boundary

## Status

Accepted for deterministic V1.

## Decision

Conversation live events use Redis pub/sub behind a tenant-filtered event bus. Publishers and the SSE controller depend on the `CONVERSATION_LIVE_EVENT_BUS` interface token rather than Redis directly.

Each API or worker process publishes events to one versioned Redis channel. Every event carries a server-derived clinic ID, and each authenticated SSE stream filters on its resolved clinic context.

## Consequences

- Separately deployed workers and multiple API instances provide the same browser live updates.
- Redis is required for production live-event fan-out.
- Events use server-derived clinic IDs and authenticated clinic subscriptions.
- An in-memory path exists only for isolated unit tests that construct the event bus without application configuration.
- Cross-instance integration coverage verifies tenant filtering.
