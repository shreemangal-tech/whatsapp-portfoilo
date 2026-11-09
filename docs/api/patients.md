# Patients API

`GET /api/v1/patients?search=` requires `PATIENT_READ` and derives clinic scope from the authenticated membership. It returns at most 250 contacts ordered by most recent activity. Search matches name, WhatsApp number, or email within the active clinic.

The summary includes contact identity, active/blocked status, first/last seen timestamps, appointment count, and the next held/confirmed appointment time. It intentionally excludes message bodies, diagnosis, symptoms, prescriptions, reports, medical history, and clinical notes.
