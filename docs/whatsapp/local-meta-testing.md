# Local Meta WhatsApp testing

This guide exposes the local API to Meta for development only. Never paste a real access token, app secret, patient payload, or encryption key into source control, screenshots, tickets, or this document.

## Prerequisites

- Node.js 24 or newer, pnpm 11, Git, and Docker Desktop;
- a Meta developer account and provider-owned Meta app with the WhatsApp use case;
- a Meta test WABA/test phone number or a consented non-production business number;
- `cloudflared` installed from the [official Cloudflare download](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/);
- the Meta app ID, app secret, Embedded Signup configuration ID, and a locally generated webhook verify token.

Quick Tunnels are development-only, have no SLA, and do not support SSE. That is acceptable for Meta webhook calls, but open the admin UI directly at `http://localhost:3000` instead of through the Quick Tunnel. See the [Cloudflare Quick Tunnel documentation](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/).

## 1. Configure local environment

From PowerShell in the repository root:

```powershell
Copy-Item .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Run the key-generation command separately for `AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY`, `META_WEBHOOK_VERIFY_TOKEN`, and `PLATFORM_BOOTSTRAP_TOKEN`. Put the generated values only in `.env` or a secret manager. Set these non-secret values too:

```dotenv
NODE_ENV=development
API_PORT=3001
APP_BASE_URL=http://localhost:3001
ADMIN_BASE_URL=http://localhost:3000
NEXT_PUBLIC_API_BASE_URL=http://localhost:3001/api/v1
DATABASE_URL=postgresql://clinic_app:change-me@localhost:5432/clinic_receptionist?schema=public
REDIS_URL=redis://localhost:6379
QUEUE_WORKERS_ENABLED=true
WHATSAPP_GRAPH_API_VERSION=v25.0
WHATSAPP_REQUEST_TIMEOUT_MS=10000
AUTH_SECRET=<generated-32-byte-value>
TOKEN_ENCRYPTION_KEY=<generated-32-byte-value>
TOKEN_ENCRYPTION_KEY_VERSION=1
WHATSAPP_INTERACTION_SIGNING_SECRET=<generated-32-byte-value>
META_APP_ID=<provider-meta-app-id>
META_APP_SECRET=<provider-meta-app-secret>
META_WEBHOOK_VERIFY_TOKEN=<generated-platform-verify-token>
META_EMBEDDED_SIGNUP_CONFIG_ID=<meta-embedded-signup-config-id>
META_EMBEDDED_SIGNUP_REDIRECT_URI=http://localhost:3000/
```

Use the Graph API version currently enabled and tested for the Meta app. Do not change the version in only one code path.

## 2. Start infrastructure and applications

```powershell
pnpm install
pnpm infra:up
pnpm db:deploy
$env:QUEUE_WORKERS_ENABLED='false'
pnpm --filter @clinic/api dev
```

Start the worker and admin in two more PowerShell windows:

```powershell
$env:QUEUE_WORKERS_ENABLED='true'
pnpm --filter @clinic/api exec tsx src/worker.ts
```

```powershell
pnpm --filter @clinic/admin dev
```

For the simpler combined development command, close the three processes above, restore `$env:QUEUE_WORKERS_ENABLED='true'`, and run `pnpm dev`. It starts the API and admin, and the API hosts workers. Do not also start the separate worker in that mode.

In another PowerShell window:

```powershell
Invoke-RestMethod http://localhost:3001/health/live
Invoke-RestMethod http://localhost:3001/health/ready
```

Both must be healthy before configuring Meta.

## 3. Create the public HTTPS callback

In a third PowerShell window:

```powershell
pnpm.cmd whatsapp:tunnel
```

This command first checks that the API is ready, locates `cloudflared`, starts the
Quick Tunnel, and prints the exact Meta callback URL. To check the prerequisites
without starting a tunnel, run:

```powershell
pnpm.cmd whatsapp:tunnel:check
```

The printed callback has this shape:

```text
https://<random>.trycloudflare.com/webhooks/whatsapp
```

Keep this terminal, the API, and the worker running. Closing the tunnel terminal
stops inbound WhatsApp delivery. Every new Quick Tunnel gets a different URL, so
you must update and verify the Meta callback again before sending a test message.

## 4. Configure the Meta dashboard

1. Open the provider-owned app in Meta for Developers.
2. Open the WhatsApp use case, then its Webhooks/Configuration area. Meta may rename the navigation label.
3. Set **Callback URL** to the exact public URL above.
4. Set **Verify token** to the exact `META_WEBHOOK_VERIFY_TOKEN` value used by the running API.
5. Select **Verify and save**. This proves only the callback challenge; it does not prove WABA ownership, phone validation, subscription, inbound delivery, or outbound sending.
6. Register the phone for Cloud API messaging with `/{PHONE_NUMBER_ID}/register`, then subscribe the WhatsApp Business Account to the `messages` field. Embedded Signup completion performs both calls in that order with a server-generated encrypted six-digit PIN.
7. In WhatsApp API Setup, use the Meta test WABA and test number. Add only consented recipients allowed by Meta’s test-number rules.
8. Never copy the temporary dashboard token into source files. Use Embedded Signup so the server exchanges the one-time code and encrypts the resulting token.

## 5. Bootstrap the provider and create a demo clinic

Bootstrap works only while no Platform Owner exists. Remove `PLATFORM_BOOTSTRAP_TOKEN` from the runtime after success.

```powershell
$headers = @{ 'X-Platform-Bootstrap-Token' = '<bootstrap-token-from-env>' }
$body = @{
  email = 'provider-owner@example.test'
  name = 'Provider Owner'
  password = '<strong-local-password>'
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://localhost:3001/api/v1/platform/bootstrap -Headers $headers -ContentType 'application/json' -Body $body
```

Log in through `POST /api/v1/auth/login`, keep the short-lived bearer token only in the current terminal, then create a clinic and first owner:

```powershell
$auth = @{ Authorization = 'Bearer <short-lived-access-token>' }
$clinic = @{
  clinic = @{ name = 'Meta Demo Clinic'; slug = 'meta-demo-clinic'; timezone = 'Asia/Kolkata' }
  owner = @{ email = 'clinic-owner@example.test'; name = 'Clinic Owner'; password = '<strong-local-password>' }
} | ConvertTo-Json -Depth 4
Invoke-RestMethod -Method Post -Uri http://localhost:3001/api/v1/platform/clinics -Headers $auth -ContentType 'application/json' -Body $clinic
```

Call `POST /api/v1/platform/clinics/{clinicId}/whatsapp/signup-session` immediately before launching Embedded Signup. Submit Meta’s returned `code`, `wabaId`, `phoneNumberId`, and the returned one-time `state` to `POST /api/v1/platform/clinics/{clinicId}/whatsapp/complete-signup`.

For the first Meta **test WABA** before Embedded Signup approval is available, log in to the admin as the Platform Owner, select the Demo Clinic, and open Settings → WhatsApp. Enter the test WABA ID, test phone-number ID, display number, Meta temporary access token, and a separately generated clinic fallback verify token. Then select these actions in order:

1. **Connect WhatsApp** — encrypts and stores the values but does not claim readiness;
2. **Validate with Meta** — verifies the exact token, WABA ID, and phone-number ID;
3. **Subscribe WABA** — calls Meta’s `/{WABA_ID}/subscribed_apps` endpoint and combines that proof with the platform callback verification.

Only after all three actions and the platform callback challenge succeed may Settings show `ready: true`. The clinic fallback token is not the Meta dashboard callback token; the Meta dashboard uses the single platform `META_WEBHOOK_VERIFY_TOKEN`.

## 6. LIVE-01: first outbound smoke test

This first step proves that Meta's test phone number and registered recipient work before diagnosing the application.

1. In Meta for Developers, open WhatsApp **API Setup** or **Try it out**.
2. Select the Meta test phone number and add your own consented WhatsApp number as the recipient.
3. Select Meta's provided approved test template and choose **Send message**.
4. Confirm the message arrives on your phone. Record only the UTC time, sanitized recipient suffix, test WABA ID, test phone-number ID, and result. Never record the temporary token.

Expected: the Meta dashboard reports success and the registered phone receives the template. This is only a Meta asset smoke test; application outbound is proven in LIVE-02's automatic reply and LIVE-05's queued template.

## 7. LIVE-02: first inbound `Hi` test

1. Keep the API, worker, admin, and tunnel running.
2. From the registered recipient phone, send exactly `Hi` to the Meta test number.
3. In Admin, open the Demo Clinic and then **Inbox**.
4. Confirm one patient and one conversation appear under the Demo Clinic and that the deterministic root-menu reply arrives in WhatsApp.
5. Refresh **Settings → WhatsApp**. Confirm recent-webhook evidence is present. The asynchronous provider read receipt should also complete without affecting the reply.
6. Send `Hi` once more only as a normal second message; do not replay or alter Meta webhook payloads manually during live acceptance.

Expected: every message and reply belongs to the Demo Clinic, the reply uses the Demo Clinic's receiving phone connection, and no default clinic is used.

## 8. LIVE-03: appointment booking

Before this test, create at least one active service, doctor, doctor-service link, and future weekly schedule in the Demo Clinic.

1. On WhatsApp choose **Book appointment**.
2. Choose the Demo Clinic service, doctor, date, and an available slot using the returned list/buttons.
3. Confirm the booking.
4. In Admin open **Appointments** and confirm the patient, service, doctor, local clinic time, `CONFIRMED` status, and booking reference.
5. Try the same stale slot from a second consented test recipient only if available. It must not create a double booking.

Expected: exactly one appointment is created from current PostgreSQL data; no mock clinic/doctor/service data is used.

## 9. LIVE-04: human takeover

1. Open the LIVE-02 conversation in Admin **Inbox** and choose **Take over**.
2. Confirm its mode is `HUMAN`.
3. Send `Hi while human` from WhatsApp.
4. Confirm the inbound message appears in the same conversation but no bot reply is sent.
5. Send one manual staff reply from Admin and confirm it arrives in WhatsApp and is visible/audited in the conversation.
6. Choose **Resume bot**, then send `Hi` again and confirm automation resumes.

Expected: HUMAN mode never races with or leaks an automated response.

## 10. LIVE-05: sent, delivered, read, and failed statuses

1. In Meta Manager, ensure at least one zero-parameter template is approved for the test WABA, then use **Settings → WhatsApp → Sync templates**.
2. In the Test message area select the existing LIVE-02 conversation and the approved zero-parameter template, then choose **Queue test message**.
3. Confirm the admin message becomes `SENT`, then `DELIVERED`. Open the message on the recipient phone and wait for `READ` if read receipts are enabled on the phone/account.
4. Record sanitized provider message ID suffixes and UTC transition times only.
5. To test `FAILED`, use a dedicated non-patient test case that Meta will reject, such as a deliberately invalid test recipient or a disabled/rejected test template. Do not modify production data or a real patient's number. Confirm Operations shows the stable failure and that an authorized replay is bounded and audited.

Expected: callbacks update the same tenant message in order, the provider message ID is persisted, and failure is visible rather than silently retried forever.

Stop immediately if a phone ID resolves to the wrong clinic, a duplicate repeats a business action, HUMAN mode produces a bot reply, a token appears in logs, or an appointment crosses clinic boundaries. LIVE-01 through LIVE-05 must all have captured, sanitized evidence before changing `PILOT READY` to `YES`.

## 11. Stop

Press `Ctrl+C` in the app and tunnel terminals, then run:

```powershell
pnpm infra:down
```
