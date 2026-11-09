# Appointment confirmation delivery

Every successful reception, portal, or automated booking stages an `APPOINTMENT_CONFIRMATION` notification in the same PostgreSQL transaction as the appointment, portal grant, audit event, and reminder state. The database record owns a generation number and an encrypted copy of the one-time portal credential. Grant hashes remain the portal authentication source of truth; neither messages nor API responses expose the raw credential.

After commit, the notification dispatcher creates a tenant-scoped outbound message. It sends free-form text only when the conversation has a real inbound message within Meta's 24-hour window. Otherwise it requires an active, approved `APPOINTMENT_CONFIRMATION` template whose parameter mapping includes `PORTAL_URL`. It never fabricates `lastInboundAt`.

The worker decrypts the portal credential only while constructing the provider request. Fixed-time confirmations show the appointment time. Token-queue confirmations show the public queue-session range and token number; they do not show the hidden capacity allocation time.

## Staff endpoints

Both endpoints require bearer authentication, an active clinic context derived from the user's membership, and the normal appointment permission checks.

- `GET /api/v1/appointments/:id/notification` returns the newest delivery status, attempts, safe failure code, and update time.
- `POST /api/v1/appointments/:id/send-new-link` revokes the current portal grant and its sessions, creates a fresh grant and notification generation, and attempts dispatch. The previous raw link cannot be recovered from the hash-only grant record.

## Recovery

Pending records are reconciled at startup and every 30 seconds. Queue handoff failures retain the staged message and expose `OUTBOUND_QUEUE_UNAVAILABLE`; reconciliation resets and re-enqueues that same message. Provider rejection and retry exhaustion update both the message and its linked notification, so staff can see that delivery failed. A notification is never recreated merely because queue delivery is retried.
