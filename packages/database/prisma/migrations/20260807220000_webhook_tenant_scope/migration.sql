-- Webhook records are tenant-owned and must resolve through a stored connection.
ALTER TABLE "whatsapp_connections"
ADD COLUMN "verify_token_hash" TEXT;

ALTER TABLE "webhook_events"
ADD COLUMN "clinic_id" UUID NOT NULL,
ADD COLUMN "whatsapp_connection_id" UUID NOT NULL;

CREATE UNIQUE INDEX "whatsapp_connections_provider_verify_token_hash_key"
ON "whatsapp_connections"("provider", "verify_token_hash");

CREATE INDEX "webhook_events_clinic_id_received_at_idx"
ON "webhook_events"("clinic_id", "received_at");

CREATE INDEX "webhook_events_whatsapp_connection_id_processing_status_received_at_idx"
ON "webhook_events"("whatsapp_connection_id", "processing_status", "received_at");

ALTER TABLE "webhook_events"
ADD CONSTRAINT "webhook_events_clinic_id_fkey"
FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "webhook_events"
ADD CONSTRAINT "webhook_events_whatsapp_connection_id_fkey"
FOREIGN KEY ("whatsapp_connection_id") REFERENCES "whatsapp_connections"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
