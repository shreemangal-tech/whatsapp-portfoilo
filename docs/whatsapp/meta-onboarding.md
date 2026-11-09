# Meta WhatsApp onboarding

The product provider owns the Meta app. Each clinic owns or selects its own WhatsApp Business Account, phone number, and Meta billing relationship. The Platform Owner creates the clinic and its first clinic-owner account; no manual database row is required.

## Production flow

1. A one-time `PLATFORM_BOOTSTRAP_TOKEN` creates the first Platform Owner through `POST /api/v1/platform/bootstrap`. Remove that secret after success.
2. The Platform Owner calls `POST /api/v1/platform/clinics` to atomically create a clinic, user, and `OWNER` membership.
3. The Platform Owner starts a tenant-bound, ten-minute Embedded Signup session at `POST /api/v1/platform/clinics/{clinicId}/whatsapp/signup-session`.
4. In the Provider Workspace, the Platform Owner selects the clinic. Before the button becomes actionable, the browser creates the short-lived server session and loads Meta's JavaScript SDK from `connect.facebook.net`. The click then calls `FB.login` directly with the server-returned configuration ID. Expiring prepared sessions are refreshed while the action is disabled.
5. Completion consumes the state once, exchanges Meta’s code server-side, validates the exact WABA and phone IDs, registers the phone number for Cloud API messaging, subscribes the WABA, encrypts the token and registration PIN, and stores the clinic connection.
6. Readiness requires validated credentials and assets, WABA subscription, and verified platform callback. A callback GET challenge alone never marks a clinic ready.
7. The Platform Owner/provider prepares and synchronizes approved patient messages for the selected clinic. Clinic staff only choose supported message behaviors such as appointment reminders. Recent webhook and successful-outbound timestamps are operational evidence, not substitutes for validation.

The browser never receives the permanent/business access token or app secret. Access tokens are encrypted at rest and never returned by clinic or platform APIs.

The Embedded Signup listener accepts only Meta's documented Facebook origins and `WA_EMBEDDED_SIGNUP` messages. It validates the returned WABA and phone-number IDs, safely ignores malformed or unrelated messages, and removes its listener when the attempt succeeds, fails, expires, is cancelled, or the selected clinic changes. Completion uses the authorization code plus the exact state and clinic captured when the ten-minute server session was created. The server generates a cryptographically secure six-digit PIN for each phone and reuses its encrypted value on retry, so a failure after registration can safely repeat `POST /{PHONE_NUMBER_ID}/register` without changing the two-step verification PIN. Neither the PIN nor access token is returned or logged. The UI refreshes the database-backed clinic status after completion and does not represent `PENDING` or `ERROR` as connected.

A connection becomes `CONNECTED` only after credentials and exact assets are validated, phone registration is `REGISTERED`, the WABA subscription is `SUBSCRIBED`, and the platform callback has been verified. A failed registration remains persisted as `ERROR` for a new Embedded Signup session to retry; it is never treated as messaging-ready.

Meta documents the current Facebook Login for Business browser flow as `FB.login` with `config_id`, `response_type: 'code'`, `override_default_response_type: true`, and an empty `extras.setup` object. The hosting origin must be registered in the app's Allowed Domains and Valid OAuth Redirect URIs, but `redirect_uri` is not a launch option and is not sent in this JavaScript SDK code exchange. The API exchanges the 30-second code with `client_id`, `client_secret`, and `code`; the app secret never reaches the browser. Meta's current Cloud API implementation sample does not require `sessionInfoVersion`, so the application does not send that legacy flow parameter. See Meta's [Embedded Signup implementation guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation/) for the provider-side configuration and event contract.

## External prerequisites

- Meta business verification and any required app review/advanced access;
- provider Meta app with WhatsApp and Embedded Signup configured;
- Meta-required WABA management and messaging permissions;
- stable public HTTPS callback at `https://<api-domain>/webhooks/whatsapp`;
- the WABA’s `messages` webhook subscription;
- a Meta-accepted business phone number;
- clinic billing/payment for business-initiated messages;
- approved template names and locales.

These are **BLOCKED BY META / EXTERNAL** until the real provider account completes them. Code-side tests cannot mark them passed.

For local setup and exact commands, use [local-meta-testing.md](./local-meta-testing.md).

## Live acceptance

Execute LIVE-01 through LIVE-05 from the remediation handoff. Retain only restricted provider IDs and timestamps. Pilot readiness remains **NO** until all live tests pass.
