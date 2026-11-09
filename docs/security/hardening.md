# Security hardening

The API validates inputs globally, enforces server-side RBAC and clinic context, rate-limits requests, and sends defensive content, framing, referrer, and permissions headers. Login has a stricter rate limit. Health, metrics, and Meta webhook routes are excluded only where their own authentication or platform behavior requires it.

Production must terminate HTTPS at a trusted proxy, set `TRUST_PROXY_HOPS` to the exact hop count, and enable `ENFORCE_HTTPS`. Never trust arbitrary forwarded headers. Restrict CORS to `ADMIN_BASE_URL` and use secure, HTTP-only, same-site session cookies.

The admin application applies a restrictive CSP plus framing, MIME-sniffing, referrer, and permissions policies. Revalidate CSP sources whenever the public API origin or third-party assets change.

Run lint, tests, builds, and `pnpm audit --prod --audit-level high` in CI. Deploy as non-root with a least-privilege PostgreSQL role that can use only the application database/schema and cannot create roles or databases. Place database, Redis, auth, Meta, encryption, Sentry, and metrics secrets in the deployment secret manager.

Raw provider payload retention is bounded and configurable. Operational logs and metrics exclude patient message text and identifiers. V1 intentionally stores appointment/communication operations only—not diagnosis, symptoms, prescriptions, reports, or clinical notes.

Before a pilot, perform access-control, tenant-isolation, dependency, TLS, backup/restore, and webhook-signature reviews. Rotate any credential suspected of disclosure and preserve the secret-free audit trail.
