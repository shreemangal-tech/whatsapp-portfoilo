# ADR082 — Private Firebase operational metrics

Status: accepted; local verification is recorded in `docs/IMPLEMENTATION_STATUS.md`.

The retained `/metrics` endpoint returns Prometheus text with real Firestore
aggregate counts and per-instance request counters. A configured bearer token
protects it; cloud modes fail closed without a token. Emulator-only anonymous
scraping is permitted for isolated local checks, as in the SQL development API.

Counts intentionally span the dedicated backend project and contain no tenant,
patient, message, phone, body or user labels. This endpoint is infrastructure
access, not a tenant API. Request labels use trusted router templates and a
fixed fallback for unknown URLs/methods. Aggregate reads run concurrently with
a bounded response deadline; dependency failure is visible as a stable 503.

Counters belong to one Functions instance and reset at restart. Production
collection must account for multiple instances; these counters alone are not a
durable accounting ledger. Cloud indexes, token provisioning and scraper setup
remain deployment acceptance work. PostgreSQL remains unchanged.
