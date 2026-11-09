# Patient portal and token queue pilot runbook

## Release gate

Run `pnpm test:pilot` with a disposable database whose name ends in `_test`, then run lint, typecheck, production builds, the production dependency audit, and the Nginx syntax check. Confirm all migrations are applied before enabling one doctor. Keep every existing doctor in fixed-time mode until the clinic has reviewed that doctor's queue schedule.

The production edge terminates TLS, redirects HTTP with 308, passes a trusted `X-Forwarded-Proto: https`, and rejects `/a/*`. The only valid portal page is `/a`; its credential stays in the URL fragment, which is absent from HTTP and proxy access logs. Portal responses must contain `Cache-Control: private, no-store, max-age=0`, `Pragma: no-cache`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow, noarchive`, and the portal-specific CSP.

## Real mobile link acceptance

Use a newly generated appointment link for each device. Do not copy a production token into tickets, chat, screenshots, or logs.

1. Send the confirmation to a consented test patient through the real clinic WhatsApp number.
2. Open it from Android WhatsApp, then from iPhone WhatsApp. Repeat from WhatsApp Web, Chrome, and Safari.
3. Confirm the browser reaches `/a`, the appointment loads, and the address bar/history no longer contains `#p=` after the first render.
4. Confirm a forwarded link permits only limited viewing. Cancellation and rescheduling must still require the WhatsApp verification code.
5. Confirm the original link stops working after **Send New Appointment Link**, and that the new link works.
6. Inspect Nginx and API access logs. They may contain `/a`; they must not contain the fragment credential, portal token, OTP, CSRF value, cookie, phone number, or appointment data.
7. Record device/OS/WhatsApp/browser versions, pass/fail, time, and a secret-free evidence reference in the pilot record.

If any client strips the fragment, stop the rollout. Do not switch to a query parameter. A path-token fallback requires a separate reviewed design and proxy-log controls.

## One-doctor rollout

1. Connect the clinic WABA and verify callback subscription, phone registration, and approved appointment-confirmation/authentication/reminder templates.
2. Select a doctor with no future active bookings, review services and schedule, and change the doctor to token queue mode.
3. Make one reception booking and one WhatsApp booking. Confirm sequential tokens, public session ranges, one confirmation each, working portal links, and no internal capacity time in staff or patient-facing views.
4. Exercise Call first, Complete & next, No-show & next, cancellation, patient token-session rescheduling, reminder delivery, link rotation, and provider failure recovery.
5. Compare the dashboard, appointments, patient, and inbox views. Confirm they all show the queue session and token.
6. Monitor queue failures, notification failures, webhook failures, database/Redis health, and support reports through the observation window. Expand only after the clinic owner signs off.

## Rollback and incident response

Stop new token bookings by moving only doctors without future active work back to fixed-time mode. For an active session, finish or cancel its existing entries before changing mode. Stop the worker first if asynchronous actions are causing harm, preserve PostgreSQL records, restore the last schema-compatible images, and reconcile durable queue work after recovery. Rotate any exposed credential and follow the incident-response runbook.
