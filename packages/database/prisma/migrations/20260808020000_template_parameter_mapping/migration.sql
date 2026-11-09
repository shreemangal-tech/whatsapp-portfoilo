ALTER TABLE "message_templates"
ADD COLUMN "parameter_mapping_json" JSONB NOT NULL DEFAULT '[]'::jsonb;
