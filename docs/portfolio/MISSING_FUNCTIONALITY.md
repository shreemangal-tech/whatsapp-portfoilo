# WhatsApp Portfolio — Missing Functionality and External Dependencies

This document records functional gaps, backend dependencies, and external integrations observed during the end-to-end browser and UI audit of WhatsApp Portfolio (commit `68b02e3`).

---

### Gap 1: Meta Embedded Signup Live Handshake Requires External Meta App Credentials

- **Screen**: Settings > WhatsApp Connection (`?view=Settings` -> WhatsApp)
- **Role**: Configured Business Owner (`owner@portfolio.test`)
- **Expected Behavior**: Clicking "Connect WhatsApp" launches the Meta Embedded Signup popup, captures WABA (WhatsApp Business Account) credentials, binds the phone number, and marks the connection `READY`.
- **Actual Behavior**: The embedded signup initialization checks Meta provider credentials in the backend (`/whatsapp/embedded-signup/prepare`), which return a service unavailable or unconfigured state when external Meta secrets (`META_APP_ID`, `META_APP_SECRET`, `META_SYSTEM_USER_TOKEN`) are not configured in local environment.
- **Reproduction Steps**:
  1. Sign in as `owner@portfolio.test`.
  2. Navigate to Settings > WhatsApp.
  3. Observe status showing "Not connected / Setup incomplete".
  4. Attempt to initiate connection without external Meta credentials.
- **Impact**: Real WhatsApp messages cannot be ingested or delivered in local sandbox mode without live Meta credentials and a verified phone number. Local deterministic mock responses are supported via test fixtures.
- **Evidence**: `GET /api/v1/whatsapp/connection` reports disconnected status; UI renders empty connection state with clear guidance to configure WhatsApp.
- **Dependency / Implementation Needed**: Production deployment requires registered Meta Developer App with WhatsApp Business API permissions and valid Meta webhook subscription tokens.

---

### Gap 2: Cross-Port Localhost Cookie Isolation on Page Hard Refresh

- **Screen**: Global Application Shell (`/`)
- **Role**: All authenticated roles (Business Owner, Platform Owner, Unassigned Owner)
- **Expected Behavior**: Refreshing the browser page (`F5`) or navigating directly to a deep URL after authentication maintains the session using the HTTP-only refresh token cookie.
- **Actual Behavior**: On local preview, Next.js frontend runs on `http://localhost:3000` while the NestJS API runs on `http://localhost:3001`. The backend sets `clinic_refresh` cookie with `SameSite=Strict; Path=/api/v1/auth`. Under standard browser security policies for different ports on localhost, cross-port credentialed requests on initial page load omit `SameSite=Strict` cookies. In-app client-side navigation preserves the active in-memory access token across all views, but hard browser reloads require re-authenticating.
- **Reproduction Steps**:
  1. Sign in as `owner@portfolio.test` at `http://localhost:3000`.
  2. In-app SPA navigation between Dashboard, Inbox, Calendar, and Settings maintains active session.
  3. Perform a hard browser reload (`Ctrl+F5`) on `http://localhost:3000/?view=Calendar`.
  4. Notice the SPA initial session exchange returns 401 and falls back to sign-in card.
- **Impact**: Local developer experience requires in-app navigation or re-login upon hard reload.
- **Evidence**: Network log confirms `POST http://localhost:3001/api/v1/auth/refresh` returns 401 on hard reload when cross-port `SameSite=Strict` cookie is omitted.
- **Dependency / Implementation Needed**: In production, Next.js and NestJS are hosted behind an Nginx reverse proxy or Firebase Hosting rewrites under the same origin (e.g., `portfolio.domain.com` and `portfolio.domain.com/api/v1`), which sends same-origin cookies without cross-port isolation.

---

### Gap 3: Live WhatsApp Template Sync and Message Delivery Window

- **Screen**: Settings > WhatsApp > Templates & Reminders
- **Role**: Configured Business Owner
- **Expected Behavior**: Business owner can sync and assign Meta-approved templates for automated booking confirmations and 24-hour appointment reminders.
- **Actual Behavior**: Template listing displays local fallback defaults or empty states when the Meta Graph API is not reachable.
- **Reproduction Steps**:
  1. Navigate to Settings > WhatsApp.
  2. Inspect Template sync and Reminders cards.
- **Impact**: Template creation and editing must occur in Meta Business Manager; portfolio UI manages local assignments once synced.
- **Evidence**: `GET /whatsapp/templates` returns empty array when Meta Graph token is absent.
- **Dependency / Implementation Needed**: Integration with Meta Graph API `/v20.0/{waba_id}/message_templates` requires approved WABA. Local mock fixtures provide offline template assignment verification.
