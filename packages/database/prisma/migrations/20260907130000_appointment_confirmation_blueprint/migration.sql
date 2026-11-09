-- System-owned utility-template choice required for proactive appointment-link delivery.
INSERT INTO "message_template_blueprints" (
    "id", "code", "title", "description", "language_code", "language_label",
    "purpose", "provider_template_name", "body_text", "footer_text",
    "example_values_json", "parameter_mapping_json", "sort_order", "updated_at"
) VALUES (
    '10000000-0000-4000-8000-000000000006',
    'appointment_confirmation_portal_en_us',
    'Appointment confirmation with secure link',
    'Confirms the appointment and provides its secure view and management link.',
    'en_US',
    'English',
    'APPOINTMENT_CONFIRMATION',
    'clinic_appointment_confirmation_portal_v1',
    'Hello {{1}}, your appointment at {{2}} with {{3}} is confirmed for {{4}}. View or manage it securely: {{5}}',
    'Keep this link private.',
    '["Sample Patient", "Example Clinic", "Example Doctor", "15 January at 10:00 AM", "https://appointments.example.test/a#p=sample"]'::jsonb,
    '["PATIENT_NAME", "CLINIC_NAME", "DOCTOR_NAME", "APPOINTMENT_LOCAL_DATETIME", "PORTAL_URL"]'::jsonb,
    5,
    CURRENT_TIMESTAMP
);
