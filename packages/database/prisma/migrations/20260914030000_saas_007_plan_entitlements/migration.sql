-- SAAS-007: durable platform-scoped audit events for plan administration.
-- Clinic audit_logs remain tenant-bound; platform plan changes have no clinic.

CREATE TABLE "platform_audit_logs" (
  "id" UUID NOT NULL,
  "actor_user_id" UUID,
  "actor_type" TEXT NOT NULL DEFAULT 'USER',
  "action" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" UUID,
  "before_json" JSONB,
  "after_json" JSONB,
  "request_id" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "platform_audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "platform_audit_logs_created_at_idx"
  ON "platform_audit_logs"("created_at");
CREATE INDEX "platform_audit_logs_entity_type_entity_id_idx"
  ON "platform_audit_logs"("entity_type", "entity_id");
CREATE INDEX "platform_audit_logs_actor_user_id_idx"
  ON "platform_audit_logs"("actor_user_id");

ALTER TABLE "platform_audit_logs"
  ADD CONSTRAINT "platform_audit_logs_actor_user_id_fkey"
  FOREIGN KEY ("actor_user_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
