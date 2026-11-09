# Patient appointment portal

## Route and credential handling

The public portal is served at `/a`. Its long-lived grant arrives only in the URL fragment as `#p=<grant>`, so the HTTP request path remains `/a`. The client reads the fragment once, removes it from browser history immediately, and exchanges it for the host-only HttpOnly portal-session cookie. It never writes the grant or session credential to browser storage.

Opening `/a` without a fragment attempts to resume an existing valid portal session. Invalid, expired, and replaced links share one privacy-safe error state and do not reveal whether an appointment or patient exists. Logout revokes the browser session and switches to a signed-out state.

## Appointment presentation

Both appointment modes use the strict, appointment-scoped API projection. Fixed-time appointments show the clinic-local date and exact start/end time. Token-queue appointments show the session range, the patient's token, the current token, and the number of active patients ahead. The queue refreshes every 30 seconds while the tab is visible and can also be refreshed manually; refreshes use the existing browser session and send no WhatsApp message.

The view displays only the masked patient identity, booking reference, clinic contact/location, doctor, service, fee, and appointment status. Directions use a fixed Google Maps destination URL built from stored coordinates or address. Clinic phone actions use `tel:`. No third-party scripts, trackers, clinical data, other appointments, or other patients are rendered.

## Browser response policy

Next.js applies `Referrer-Policy: no-referrer` to the application security headers. `/a` additionally receives `Cache-Control: private, no-store, max-age=0`, `Pragma: no-cache`, and `X-Robots-Tag: noindex, nofollow, noarchive`; route metadata also disables indexing and caching. The portal uses React text rendering and does not render untrusted HTML.

## Verification

Component coverage proves immediate fragment removal, one-time grant exchange, masked rendering, absence of the raw grant in the page, 30-second token polling registration, and manual refresh. Presentation tests cover fragment parsing, timezone-stable date labels, fee formatting, and safe directions URLs. Admin lint, strict type checking, unit/view tests, and the production build include `/a`.
