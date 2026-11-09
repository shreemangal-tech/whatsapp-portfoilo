# WhatsApp End-to-End Operations and Incident Report

## Purpose

This report explains how a patient message moves through the system, why a
message can stop, what happened in the 2026-08-09 `Hi` incident, and the exact
development and production operating procedure.

## Incident result

The application did not receive the new patient `Hi` message.

Evidence at the time of diagnosis:

- API readiness returned HTTP 200.
- PostgreSQL and Redis were healthy.
- the clinic WhatsApp connection was `CONNECTED`, credentials and assets were
  `VALIDATED`, and the WABA subscription was `SUBSCRIBED`;
- manual outbound messages were accepted by Meta at 09:32 and 09:33 UTC;
- no new webhook event existed after 2026-08-08 20:14 UTC;
- no `cloudflared` process was running.

Therefore the failure was before the application: Meta was calling a previous
Cloudflare Quick Tunnel URL that no longer existed. No bot, queue, doctor,
service, or database rule had an opportunity to process the new `Hi`.

### Follow-up after replacing the callback

Meta verified the replacement callback at 2026-08-09 10:10:33 UTC. New webhook
events arrived at 10:11:20 and 10:12:05 UTC and both reached `PROCESSED`. The
10:12:05 event persisted an inbound `Hi` for `+91 93156 99152`, proving that the
new callback, signature verification, tenant routing, queue, and inbound worker
were operating correctly.

That `Hi` arrived while its conversation was in `HUMAN` / `HANDOFF` mode, so
the automation service intentionally returned `BYPASSED_HUMAN` and did not
create a bot reply. The conversation was subsequently returned to `BOT` /
`ROOT_MENU`; a new message must be sent after that transition to test the bot.

### Follow-up after resuming the bot

After automation resumed, the system created the deterministic interactive
welcome menu, but Meta rejected it with `PROVIDER_AUTHENTICATION_FAILED`. The
connection was correctly changed to `ERROR` with credentials marked `REVOKED`.
The saved Meta access token must be replaced before Meta can deliver any bot or
staff reply.

The incident also exposed a resilience defect: later inbound webhooks could be
rolled back when their automatic response could not be staged against an
unavailable connection. This was corrected so the inbound patient message,
conversation update, processed webhook, and a visible failed bot reply are
persisted atomically. The provider outage is now visible without losing the
patient's message. Regression coverage verifies this behavior.

### Follow-up: booking stopped after doctor selection

On 2026-08-09, a live test successfully reached service and doctor selection,
then appeared to stop. Database evidence showed that the inbound doctor choice
was processed and the conversation moved to `BOOK_DATE`. The generated outbound
date picker contained about 30 rows across multiple sections and failed with
`PROVIDER_REQUEST_INVALID`.

WhatsApp list messages permit at most 10 selectable rows in total. The booking
and rescheduling date prompts are now capped at 10, every list helper caps its
total rows, and the shared outbound schema rejects oversized lists before they
can be queued. Unit and booking integration coverage protect this limit. See
`docs/WHATSAPP_BOOKING_FLOW.md` for the complete patient flow and retest steps.

## Current development recovery

A new Quick Tunnel was started, its callback challenge returned HTTP 200, and
Meta has now verified and delivered signed events to it:

```text
https://flows-cabin-bear-geek.trycloudflare.com/webhooks/whatsapp
```

This URL is temporary. Inbound delivery is currently working, but it will stop
when this Quick Tunnel exits. A replacement URL must then be saved in Meta.

## Complete message flow

```mermaid
flowchart LR
  patient["Patient WhatsApp"] --> meta["Meta Cloud API"]
  meta -->|"Signed HTTPS webhook"| public["Stable public callback"]
  public --> api["API webhook endpoint"]
  api --> verify["Signature and clinic connection resolution"]
  verify --> event["Idempotent webhook event in PostgreSQL"]
  event --> queue["Redis/BullMQ inbound queue"]
  queue --> worker["Webhook worker"]
  worker --> conversation["Patient and conversation state"]
  conversation --> automation["Deterministic booking/information flow"]
  automation --> outbound["Persisted outbound message"]
  outbound --> sendQueue["Redis/BullMQ outbound queue"]
  sendQueue --> provider["Meta provider adapter"]
  provider --> meta
  meta -->|"sent/delivered/read/failed webhook"| api
```

### 1. Meta receives the patient message

The patient sends `Hi` to the WhatsApp Business phone. Meta owns this first
step. In test-number mode, the patient phone must be an allowed test recipient.

### 2. Meta calls the public callback

Meta sends a signed POST request to:

```text
https://your-public-host/webhooks/whatsapp
```

`localhost` cannot be used by Meta. A Cloudflare Quick Tunnel can expose the
local API for development, but its hostname changes whenever the tunnel is
restarted.

### 3. The API validates and persists the webhook

The API:

1. verifies `X-Hub-Signature-256` using the Meta app secret and raw body;
2. reads the Meta phone-number ID from the payload;
3. resolves the clinic from the stored WhatsApp connection;
4. stores a tenant-scoped webhook event;
5. treats a repeated provider event ID as a duplicate;
6. acknowledges Meta quickly;
7. enqueues durable background processing.

Invalid signatures, unknown phone IDs, malformed payloads, and unavailable
queues fail with stable error codes without leaking secrets.

### 4. The worker creates or loads the conversation

The worker creates or finds the patient using clinic ID plus WhatsApp number,
then creates or loads the conversation using clinic, patient, and clinic phone
number. Each conversation is isolated to its clinic.

### 5. HUMAN mode versus BOT mode

- `BOT`: deterministic automation handles the patient message.
- `HUMAN`: automation remains silent and clinic staff reply from Inbox.
- **Take over** changes the conversation to `HUMAN` and records the staff actor.
- **Resume bot** returns it to `BOT` with a fresh root-menu state.

If a conversation is still in HUMAN mode, a patient `Hi` appears in Inbox but
does not receive an automatic menu. This is intentional human-takeover safety.

### 6. What `Hi` does in BOT mode

`Hi`, `hello`, `menu`, and equivalent root requests produce the clinic welcome
menu. Booking, availability, cancellation, rescheduling, fees, services, hours,
and address flows are deterministic and do not depend on an LLM.

### 7. Outbound sending

The response is stored before sending, assigned a clinic WhatsApp connection,
and added to the outbound queue. The provider adapter sends it to Meta and
stores the Meta message ID. Later webhooks move status monotonically through
`QUEUED`, `SENT`, `DELIVERED`, `READ`, or `FAILED`.

### 8. WhatsApp messaging-window policy

Staff can send normal free-form replies for 24 hours after the latest patient
message. Outside that window an approved template is required. The UI warns
before submit, and the API enforces the same rule.

## Development startup procedure

### Terminal 1 — infrastructure and application

```powershell
pnpm.cmd infra:up
pnpm.cmd dev
```

Keep the application process running.

### Terminal 2 — development webhook tunnel

```powershell
pnpm.cmd whatsapp:tunnel
```

The command:

- checks that the API is ready;
- finds the installed `cloudflared` executable, including the standard Windows
  installation directories;
- starts a Quick Tunnel;
- prints the exact Meta callback URL;
- remains in the foreground so it is obvious when inbound delivery stops.

Keep this terminal open. Closing it stops inbound WhatsApp.

To check prerequisites without opening a tunnel:

```powershell
pnpm.cmd whatsapp:tunnel:check
```

### Meta dashboard update

Every time a new Quick Tunnel hostname is created:

1. open the Meta app;
2. go to WhatsApp → Configuration or the webhook configuration area;
3. replace **Callback URL** with the exact printed URL;
4. enter the platform `META_WEBHOOK_VERIFY_TOKEN` from the API environment;
5. select **Verify and save**;
6. confirm the WhatsApp Business Account is subscribed;
7. confirm the `messages` webhook field is subscribed.

The verify token must not be pasted into source code, committed, logged, or
included in screenshots.

## Fast troubleshooting table

| Observation                                            | Failed layer                      | Action                                                                  |
| ------------------------------------------------------ | --------------------------------- | ----------------------------------------------------------------------- |
| No new `webhook_events` row                            | Meta callback/tunnel/subscription | Check public URL, tunnel process, callback, and `messages` subscription |
| Webhook row is `RECEIVED` only                         | inbound queue/worker              | Check Redis and worker process                                          |
| Webhook row is `FAILED`                                | processing/domain error           | Inspect sanitized event error and retry through Operations              |
| Inbound message exists, no outbound row, mode is HUMAN | human takeover                    | Staff replies or selects **Resume bot**                                 |
| Outbound row is `QUEUED`                               | outbound worker/Redis             | Check worker and queue                                                  |
| Outbound row is `FAILED` with authentication           | access token                      | Replace token in Settings                                               |
| Outbound row is `FAILED` with invalid request          | template/test-recipient/payload   | Check Meta test recipient, template, and provider guidance              |
| Doctor says not bookable                               | clinic setup                      | Assign a service and save doctor working hours                          |
| Manual reply blocked                                   | 24-hour window                    | Send an approved template first                                         |

## Production requirement

Do not use `trycloudflare.com` Quick Tunnels in production. They have temporary
hostnames and no uptime guarantee. Production needs:

- a deployed HTTPS API with a stable domain, or a named authenticated
  Cloudflare Tunnel with a stable hostname;
- a service manager that automatically restarts the API and workers;
- monitored PostgreSQL, Redis, queues, webhook freshness, and provider errors;
- Meta business verification, production phone ownership, billing, approved
  templates, and the required app permissions;
- alerting when webhook ingestion or outbound success drops.

With a stable production callback, restarting the application does not require
editing the Meta dashboard.

## Verification checklist after changing the callback

1. Meta shows callback verification success.
2. Send a new `Hi` from an allowed patient number.
3. A new webhook event appears immediately.
4. The event becomes `PROCESSED` with retry count 0.
5. An inbound `TEXT` message appears in Inbox.
6. In BOT mode, a new outbound welcome menu is persisted and queued.
7. The outbound message receives a Meta message ID.
8. Status progresses to `SENT`, `DELIVERED`, or `READ`.
9. In HUMAN mode, no bot message is sent and the reply composer remains visible.

## Replacing an expired development token

1. In Meta for Developers open the app's WhatsApp **API Setup** or **Try it
   out** page.
2. Generate a fresh temporary access token. Never paste it into chat, source
   code, logs, or screenshots.
3. In Clinic Reception open **Settings → WhatsApp → Change Meta connection
   details**.
4. Under **Replace expired access token**, paste only the new token and select
   **Save and check token**.
5. Do not change the callback URL or webhook verify token during access-token
   replacement.
6. After Settings reports the connection is healthy, send a new `Hi`.

Temporary dashboard tokens are appropriate only for development. Production
must use the provider onboarding flow and a production credential lifecycle so
normal service does not depend on manually regenerating a test token.

## Security and ownership

- Platform Provider/Owner manages the Meta app and stable callback.
- Clinic Owner manages that clinic's WABA connection and replacement access
  token.
- Receptionists handle patient conversations and cannot access Meta secrets.
- Access tokens and verify tokens are encrypted at rest and never returned to
  the browser after saving.
- All webhook, patient, conversation, message, and appointment operations are
  clinic scoped.
