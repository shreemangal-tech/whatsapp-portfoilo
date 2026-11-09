# WhatsApp Appointment Booking Flow

## Purpose

This document explains, in simple English, what happens after a patient sends a
WhatsApp message, why each step exists, and how the system safely creates an
appointment.

## Patient flow

```mermaid
flowchart TD
  hi["Patient sends Hi or menu"] --> menu["Clinic welcome menu"]
  menu --> service["1. Choose service"]
  service --> doctor["2. Choose doctor or any available doctor"]
  doctor --> date["3. Choose one of up to 10 dates"]
  date --> availability["System calculates real availability"]
  availability --> slot["4. Choose an available time"]
  slot --> summary["5. Review appointment summary"]
  summary --> confirm["6. Confirm"]
  confirm --> recheck["Fresh transactional overlap check"]
  recheck -->|"Available"| booked["Appointment saved and reference returned"]
  recheck -->|"Already taken"| retry["Show fresh times; do not double-book"]
```

### Step 1: Patient opens the booking flow

The patient sends `Hi`, `menu`, or selects **Book Appointment**.

Why: the system must know that the patient wants to book, rather than see clinic
information or talk to reception.

What the system does: it loads the correct clinic from its saved WhatsApp phone
number connection and opens the deterministic booking state machine.

### Step 2: Patient chooses a service

The system shows active clinic services that are assigned to at least one active
doctor.

Why: the selected service controls the appointment duration, price, and which
doctors can provide it.

What the system does: it saves only a temporary booking draft. No appointment is
created yet. A selected ID is signed and then checked again against the same
clinic when the patient responds.

### Step 3: Patient chooses a doctor

The system shows active doctors assigned to the selected service, plus **Any
available doctor**.

Why: a doctor must actually provide that service. The `Any available doctor`
choice lets the system find the earliest suitable time across eligible doctors.

What the system does: it revalidates the doctor-service assignment and stores
the choice in the booking draft.

### Step 4: Patient chooses a date

The system shows up to 10 dates, starting from the clinic's current local date
and staying inside its booking horizon.

Why: Meta permits no more than 10 selectable rows in one WhatsApp list message.
Limiting the date picker prevents Meta from rejecting the message.

What the system does: it uses the clinic timezone, not the server timezone. When
the patient selects a date, the date is checked again to reject an expired or
forged choice.

### Step 5: System calculates real available times

For the selected date, the system combines:

- the doctor assigned to the service;
- doctor weekly working hours;
- doctor breaks and date exceptions;
- service duration and any doctor-specific duration override;
- clinic and doctor lead-time/booking-horizon rules;
- existing active appointments.

Why: a doctor record alone does not mean that doctor is available. The doctor
also needs a service assignment and working hours for the selected day.

What the system does: it returns only open slots. It does not use sample data and
does not let WhatsApp decide availability.

### Step 6: Patient chooses a time

The system shows up to 10 currently available times.

Why: this keeps the WhatsApp message within Meta's list limit and gives the
patient real, selectable options.

What the system does: it recalculates availability when the reply arrives. A
stale time is rejected and replaced with fresh options.

### Step 7: Patient reviews and confirms

The system shows the service, doctor, date, time, and fee. The patient selects
**Confirm**.

Why: the patient should see the full appointment before it is created.

What the system does: it performs a fresh transactional overlap check in
PostgreSQL. If another patient took the slot, no duplicate appointment is
created; the patient receives new available times.

### Step 8: Appointment is saved

The system creates the confirmed appointment, stores its source as WhatsApp,
records an appointment event, and returns the booking reference.

Why: PostgreSQL is the source of truth. The WhatsApp chat is only the interface.

## Why the screenshot stopped after doctor selection

The doctor reply was received and the conversation correctly moved to
`BOOK_DATE`. The old code generated approximately 30 date rows and divided them
into several sections. Meta accepts only 10 selectable rows in a list, so Meta
rejected the outbound date picker with `PROVIDER_REQUEST_INVALID`.

The correction now:

1. limits booking dates to 10;
2. applies the same limit to rescheduling dates;
3. limits all list-producing helpers to 10 total rows;
4. validates every outbound list centrally and rejects an invalid payload before
   it reaches Meta;
5. includes regression tests for both booking and rescheduling.

The previously failed message cannot be repaired in place. After the corrected
API is running, the patient should send `menu` and repeat the booking flow to
receive a newly generated valid date list.

## Common reasons a later step has no options

- **No service is shown:** the service is inactive or has no active doctor
  assignment.
- **No doctor is shown:** no active doctor is assigned to that service.
- **No time is shown:** the chosen doctor has no schedule on that date, the hours
  are outside the booking rules, or all slots are already booked.
- **Bot does not reply:** the conversation is in human/reception mode, the Meta
  token is invalid, or Meta cannot reach the current webhook callback.
- **Old button fails:** signed WhatsApp choices expire and are revalidated. Start
  again with `menu`.

## Development retest procedure

1. Keep Docker, the API/worker, and the Cloudflare tunnel running.
2. Confirm `http://localhost:3001/health/ready` returns HTTP 200.
3. Confirm Meta still contains the current public callback URL.
4. In the Inbox, select **Resume bot** if the conversation is in human mode.
5. From the allowed patient test number, send `menu`.
6. Select **Book Appointment**.
7. Select the service.
8. Select the doctor.
9. Confirm that a **Choose date** message appears with no more than 10 dates.
10. Select a date that matches the doctor's configured schedule.
11. Select a time and confirm the appointment.
12. Verify the appointment appears in the admin **Appointments** page.
