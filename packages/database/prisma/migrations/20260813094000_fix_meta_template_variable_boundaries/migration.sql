-- Meta rejects message templates when a variable is effectively the first or last
-- content in a template body. Punctuation after a trailing variable does not make
-- that placement safe enough for review. Keep meaningful static text after the
-- final placeholder in every system-owned reminder blueprint.

UPDATE "message_template_blueprints"
SET
  "body_text" = 'Hello {{1}}, this is a reminder for your appointment with {{2}} on {{3}}. We look forward to seeing you.',
  "updated_at" = CURRENT_TIMESTAMP
WHERE "code" = 'appointment_reminder_simple_en_us';

UPDATE "message_template_blueprints"
SET
  "body_text" = 'Hello {{1}}, your appointment at {{2}} is scheduled for {{3}}. Booking reference: {{4}}. Please keep this reference for your appointment.',
  "updated_at" = CURRENT_TIMESTAMP
WHERE "code" = 'appointment_reminder_reference_en_us';

UPDATE "message_template_blueprints"
SET
  "body_text" = 'नमस्ते {{1}}, {{2}} के साथ आपकी अपॉइंटमेंट {{3}} को है। हम आपसे मिलने की प्रतीक्षा कर रहे हैं।',
  "updated_at" = CURRENT_TIMESTAMP
WHERE "code" = 'appointment_reminder_simple_hi';
