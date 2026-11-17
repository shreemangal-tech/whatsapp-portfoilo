# ADR 040 — Shared WhatsApp provider foundation

Status: Accepted and verified locally, 2026-10-18. Native unit 14/14 and retained
API unit 155/155 pass, including real Nest injection. Workspace lint/typecheck/
build, frozen install and extracted-source comparison pass. Docker image build
and live provider acceptance remain unverified.

Extract the existing Meta transport, provider contracts, webhook parser and
stored-event schemas into `@clinic/whatsapp`, without Nest or persistence imports.
Keep thin injectable wrappers and original import paths in PostgreSQL's API.
Preserve the retained API's behavior and centralized Graph version configuration.

This package introduces no tenant resources, routes, webhook acknowledgement or
message processing. Encrypted connections/lookup claims, template management,
signed durable ingestion and messaging policy/delivery are subsequent work.
