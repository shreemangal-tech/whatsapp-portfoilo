-- Routing ownership is persisted independently of Redis. No existing tenant
-- is switched to V2 by this additive migration.
CREATE TABLE "portfolio_automation_runtimes" (
  "clinic_id" UUID PRIMARY KEY REFERENCES "clinics"("id") ON DELETE CASCADE,
  "engine_version" INTEGER NOT NULL DEFAULT 1 CHECK ("engine_version" IN (1, 2)),
  "phase" TEXT NOT NULL DEFAULT 'PAUSED' CHECK ("phase" IN ('ACTIVE', 'PAUSED', 'DRAINING')),
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" > 0),
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "portfolio_turn_admissions" (
  "clinic_id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL,
  "contact_id" UUID NOT NULL,
  "message_id" UUID NOT NULL,
  "direction" "MessageDirection" NOT NULL DEFAULT 'INBOUND' CHECK ("direction" = 'INBOUND'),
  "engine_version" INTEGER NOT NULL CHECK ("engine_version" IN (1, 2)),
  "runtime_revision" INTEGER NOT NULL CHECK ("runtime_revision" > 0),
  "state" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("state" IN ('PENDING', 'ASSIGNED', 'OWNER_CONTROLLED', 'BLOCKED')),
  "reason" TEXT,
  "turn_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("clinic_id", "message_id"),
  FOREIGN KEY ("clinic_id", "conversation_id", "contact_id")
    REFERENCES "conversations"("clinic_id", "id", "patient_id") ON DELETE CASCADE,
  FOREIGN KEY ("clinic_id", "conversation_id", "message_id", "direction")
    REFERENCES "messages"("clinic_id", "conversation_id", "id", "direction") ON DELETE CASCADE,
  FOREIGN KEY ("clinic_id", "conversation_id", "turn_id")
    REFERENCES "conversation_turns"("clinic_id", "conversation_id", "id") ON DELETE RESTRICT,
  CHECK (("state" = 'ASSIGNED') = ("turn_id" IS NOT NULL))
);
CREATE INDEX "portfolio_turn_admissions_recovery_idx"
  ON "portfolio_turn_admissions" ("engine_version", "state", "created_at", "message_id");
