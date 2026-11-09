# ADR 040 — Shared WhatsApp provider foundation

Status: Accepted and verified locally, 2026-10-18. Native unit 14/14 and retained
API unit 155/155 pass, including real Nest injection. Workspace lint/typecheck/
build, frozen install and extracted-source comparison pass. Docker image build
and live provider acceptance remain unverified.

Extract the existing Meta transport, provider contracts, webhook parser and
stored-event schemas into `@clinic/whatsapp`, without Nest or persistence imports.
Keep thin injectable wrappers and original import paths in PostgreSQL's API.
Firebase uses the same adapter instead of maintaining a second Graph API client.
Preserve the retained API's behavior and centralized Graph version configuration.

The native provider factory requires explicit version/app-secret configuration.
It cannot construct a live HTTP client in emulator mode. Emulator tests must
inject their transport; production/staging cannot inject one or silently use
emulator configuration. No provider request is performed at construction.

This package introduces no tenant resources, routes, webhook acknowledgement or
message processing. Encrypted connections/lookup claims, template management,
signed durable ingestion and messaging policy/delivery are subsequent work.
The complete Firebase goal remains active. PostgreSQL and production routing
are preserved; no real provider sends or cloud actions are authorized here.
