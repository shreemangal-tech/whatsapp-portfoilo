# Native WhatsApp backend — provider foundation

The shared `@clinic/whatsapp` package contains the retained Meta adapter, transport,
provider contracts, webhook parser and stored-event schemas. It has no Nest,
Prisma, Firebase or Redis dependency. PostgreSQL retains injectable wrappers and
the existing provider tokens/import paths. See [ADR040](../decisions/040-shared-whatsapp-provider.md).

The native `firebaseWhatsAppProvider` factory uses the same implementation and
requires explicit `WHATSAPP_GRAPH_API_VERSION` and `META_APP_SECRET`, with optional
bounded `WHATSAPP_REQUEST_TIMEOUT_MS` (default 10000). The URL stays pinned to the
Meta Graph origin. Construction performs no requests. Emulator construction
requires an injected transport; staging/production reject that injected emulator
transport. The factory is a dependency for upcoming connection/message services;
it is now used by the [connection storage/validation routes](NATIVE_WHATSAPP_CONNECTIONS.md).

Local verification on 2026-10-18:

- Native unit tests: 14/14, including six new provider configuration, transport,
  exact-byte signature, provider-ID and sanitized failure cases.
- Retained API unit tests: 155/155, including existing Meta payload/parser/error
  coverage and a new real Nest module injection/alias check.
- Workspace lint, strict typecheck and build pass. Frozen install and formatting
  pass. Extraction comparison confirms unchanged implementation after removing
  Nest decorators and updating imports.
- API Dockerfile now copies every transitive workspace dependency manifest and
  source, including security, scheduling and the provider package. Its dependency
  closure was checked locally. Docker image build is unverified because the local
  Docker engine is unavailable.

No tenant resource or REST operation was introduced by the foundation package.
Connection storage, durable operations, Embedded Signup, operator reconciliation
signed receipt and leased message/status processing bring the contract to 105.
Queue/persistence evidence is recorded
separately in [implementation status](../IMPLEMENTATION_STATUS.md).

Encrypted clinic connections/unique claims are covered by the later connection
package; [durable operations](NATIVE_WHATSAPP_OPERATIONS.md) cover subscribe,
disconnect/status and internal registration. Native
[Embedded Signup](NATIVE_EMBEDDED_SIGNUP.md) adds one-use encrypted onboarding.
[Operator reconciliation](NATIVE_PROVIDER_RECONCILIATION.md) requires explicit
settled-provider evidence and password confirmation. Still pending:
template lifecycle, central outbound messaging policy, deterministic booking,
human takeover/inbox/live updates,
actual notification delivery and patient portal integration. Shared parsing and
signature code alone do not make the messaging backend complete.
Native [signed webhook receipt](NATIVE_WEBHOOK_INGESTION.md) now authenticates raw
bytes, stores deduplicated pending work and verifies callbacks. The subsequent
[processor](NATIVE_MESSAGE_PROCESSING.md) implements real conversation/message/
status projection. Workflows, outbound and delivery follow-up remain unfinished.

No real recipients, cloud resources, SQL schema/data or production routing were
changed. Live Meta/cloud acceptance remains a later requirement.
