CREATE TABLE "message_template_blueprints" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "language_code" TEXT NOT NULL,
    "language_label" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'UTILITY',
    "provider_template_name" TEXT NOT NULL,
    "body_text" TEXT NOT NULL,
    "footer_text" TEXT,
    "example_values_json" JSONB NOT NULL DEFAULT '[]',
    "parameter_mapping_json" JSONB NOT NULL DEFAULT '[]',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "message_template_blueprints_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "message_template_blueprints_code_key"
    ON "message_template_blueprints"("code");
CREATE INDEX "message_template_blueprints_purpose_is_active_sort_order_idx"
    ON "message_template_blueprints"("purpose", "is_active", "sort_order");

ALTER TABLE "message_templates" ADD COLUMN "blueprint_id" UUID;
CREATE INDEX "message_templates_blueprint_id_idx" ON "message_templates"("blueprint_id");
ALTER TABLE "message_templates"
    ADD CONSTRAINT "message_templates_blueprint_id_fkey"
    FOREIGN KEY ("blueprint_id") REFERENCES "message_template_blueprints"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

-- Production reference data. These are system-owned message choices, not demo or clinic data.
INSERT INTO "message_template_blueprints" (
    "id", "code", "title", "description", "language_code", "language_label",
    "purpose", "provider_template_name", "body_text", "footer_text",
    "example_values_json", "parameter_mapping_json", "sort_order", "updated_at"
) VALUES
(
    '10000000-0000-4000-8000-000000000001',
    'appointment_reminder_simple_en_us',
    'Simple appointment reminder',
    'Patient name, doctor, and clinic-local appointment time.',
    'en_US', 'English', 'APPOINTMENT_REMINDER',
    'clinic_appointment_reminder_simple_v1',
    'Hello {{1}}, this is a reminder for your appointment with {{2}} on {{3}}.',
    'Reply if you need help with your appointment.',
    '["Sample Patient", "Example Doctor", "15 January at 10:00 AM"]'::jsonb,
    '["PATIENT_NAME", "DOCTOR_NAME", "APPOINTMENT_LOCAL_DATETIME"]'::jsonb,
    10, CURRENT_TIMESTAMP
),
(
    '10000000-0000-4000-8000-000000000002',
    'appointment_reminder_reference_en_us',
    'Reminder with booking reference',
    'Patient name, clinic, appointment time, and booking reference.',
    'en_US', 'English', 'APPOINTMENT_REMINDER',
    'clinic_appointment_reminder_reference_v1',
    'Hello {{1}}, your appointment at {{2}} is scheduled for {{3}}. Booking reference: {{4}}.',
    'Reply if you need help with your appointment.',
    '["Sample Patient", "Example Clinic", "15 January at 10:00 AM", "APT-EXAMPLE-001"]'::jsonb,
    '["PATIENT_NAME", "CLINIC_NAME", "APPOINTMENT_LOCAL_DATETIME", "BOOKING_REFERENCE"]'::jsonb,
    20, CURRENT_TIMESTAMP
),
(
    '10000000-0000-4000-8000-000000000003',
    'appointment_reminder_simple_hi',
    'सरल अपॉइंटमेंट रिमाइंडर',
    'मरीज़ का नाम, डॉक्टर और क्लिनिक के स्थानीय समय में अपॉइंटमेंट।',
    'hi', 'हिन्दी', 'APPOINTMENT_REMINDER',
    'clinic_appointment_reminder_simple_hi_v1',
    'नमस्ते {{1}}, {{2}} के साथ आपकी अपॉइंटमेंट {{3}} को है।',
    'अपॉइंटमेंट में सहायता के लिए उत्तर दें।',
    '["आशा", "डॉ शर्मा", "15 जनवरी सुबह 10:00 बजे"]'::jsonb,
    '["PATIENT_NAME", "DOCTOR_NAME", "APPOINTMENT_LOCAL_DATETIME"]'::jsonb,
    30, CURRENT_TIMESTAMP
),
(
    '10000000-0000-4000-8000-000000000004',
    'patient_follow_up_en_us',
    'Continue a patient conversation',
    'Lets staff contact a patient again after the 24-hour reply window closes.',
    'en_US', 'English', 'PATIENT_CONTACT',
    'clinic_patient_follow_up_v1',
    'Hello, this is the clinic reception team. Reply to this message if you still need help with your appointment.',
    NULL, '[]'::jsonb, '[]'::jsonb,
    40, CURRENT_TIMESTAMP
),
(
    '10000000-0000-4000-8000-000000000005',
    'patient_follow_up_hi',
    'मरीज़ से दोबारा संपर्क',
    '24 घंटे की उत्तर अवधि बंद होने के बाद स्टाफ को मरीज़ से संपर्क करने देता है।',
    'hi', 'हिन्दी', 'PATIENT_CONTACT',
    'clinic_patient_follow_up_hi_v1',
    'नमस्ते, यह क्लिनिक रिसेप्शन टीम है। यदि आपको अपनी अपॉइंटमेंट के लिए अभी भी सहायता चाहिए, तो इस संदेश का उत्तर दें।',
    NULL, '[]'::jsonb, '[]'::jsonb,
    50, CURRENT_TIMESTAMP
);
