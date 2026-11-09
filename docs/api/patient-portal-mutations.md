# Patient portal verification and appointment mutations

WP-PT-007 and WP-PT-008 add the only patient mutation path. The bearer link remains read-only. Every mutation requires the host-only portal session, the exact configured portal origin, JSON content type, a CSRF secret held only in page memory, and a WhatsApp OTP verified within ten minutes.

OTP challenges expire after five minutes, store only a keyed digest, preserve leading zeroes, allow at most five attempts, and are rate limited by session, appointment, and source address. The authentication message uses a configured Meta `AUTHENTICATION` template; the code is encrypted in the durable outbound record and decrypted only by the worker.

Cancellation and rescheduling use one-use, five-minute action intents bound to the session, clinic, appointment, action, and selected target. Commit requires a UUID idempotency key. Repeating the same request returns the recorded result; reusing a key for a different request is rejected.

`GET /api/v1/patient-portal/reschedule/options?localDate=YYYY-MM-DD` derives the doctor, patient, service, booking mode, and clinic from the authenticated appointment. It returns only selectable fixed times or queue sessions. Token-mode responses never expose the hidden capacity reservation time.

Commits lock and revalidate the appointment and target capacity in PostgreSQL. A fixed-time reschedule reuses the appointment transaction core. A queue reschedule locks both sessions in deterministic order, reserves fresh hidden capacity, allocates a new monotonic token, updates the existing appointment/queue relation atomically, resynchronizes reminders, and records patient events and audit history. Cancellation also reconciles the queue entry and cancels pending reminders.

WhatsApp delivery failure after a committed mutation does not roll back the appointment change. Public errors remain generic and logs redact portal, CSRF, OTP, cookie, and authorization values.
