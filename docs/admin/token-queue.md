# Token queue administration

Doctors can use either fixed appointment times or a token queue. Owners change this on the doctor's Overview tab. A mode change is rejected while the doctor has future active appointments or queue entries, so existing bookings never silently change meaning.

For a token-queue doctor, reception selects a patient, service, date, and an available session in the ordinary booking drawer. The API chooses hidden capacity inside that session and returns only the public session range and token number. Staff never choose or see the internal capacity time.

The Appointments workspace shows a queue panel after a token-queue doctor is selected. Staff can inspect the current token and waiting list, call the first patient, complete or mark the current patient as no-show and advance atomically, close an empty session, or refresh the snapshot. Every read and action uses the authenticated clinic context and queue permissions.

Appointment detail shows the latest secure-link delivery state. **Send New Appointment Link** revokes the previous link, creates a new encrypted outbox item, and queues delivery. The Platform Owner message setup includes an appointment-confirmation message; clinic Settings reports when proactive link delivery outside the WhatsApp reply window still needs that setup.

Token appointments display their session range and token number. Their internal `startAt` remains an allocation detail and must not be presented as the patient's appointment time.
