# ADR 009: Authentication and session strategy

- Status: Accepted
- Date: 2026-08-07

## Context

The admin application needs revocable authentication without exposing long-lived credentials to browser JavaScript. Clinic authorization will be resolved separately from authenticated membership in WP-004.

## Decision

Use short-lived signed access tokens returned to the admin client and rotating opaque refresh tokens stored only in a `Secure`, `HttpOnly`, `SameSite=Strict` cookie. Persist only a SHA-256 hash of each refresh secret. Every successful refresh atomically replaces the stored hash, so concurrent reuse of an older token fails. Logout revokes the server-side session.

Each access token contains a unique JWT ID (`jti`) and the backing session ID. Authentication revalidates the active user and session on every request, which makes logout and administrative session revocation immediately effective. Unknown users still perform an Argon2 verification against a process-local dummy hash to reduce account-enumeration timing differences.

Passwords use Argon2id. The API uses a portable WebAssembly implementation
that reads and writes standard PHC-encoded Argon2id hashes; this preserves hash
compatibility without requiring an unsigned native Node addon on hosts that
enforce application-control signing policies. Login failures are deliberately
generic and rate limited. Access-token verification also revalidates that the
user and backing session remain active.

Password reset tokens use the same opaque-token and hash-at-rest pattern. WP-003 creates the persistence foundation; notification delivery and user-management onboarding are separate work packages.

## Consequences

- Session revocation takes effect on the next authenticated request rather than only after token expiry.
- The admin app keeps access tokens in memory and never reads refresh tokens.
- Refresh requests rely on strict same-site cookies, controlled credentialed CORS, and POST-only mutation routes. The admin and API deployment must remain same-site; a future cross-site deployment requires an explicit anti-CSRF token design.
- Multiple devices can hold independent revocable sessions.
