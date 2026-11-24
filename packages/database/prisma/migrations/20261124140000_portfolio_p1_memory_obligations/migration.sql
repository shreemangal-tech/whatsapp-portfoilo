-- Additive P1 memory/obligation storage. Legacy inquiry identity is deliberately
-- nullable until a verified contact linkage/backfill can be completed.
ALTER TABLE "patients" ADD COLUMN "memory_epoch" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "memory_revision" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "patients_memory_revision_check" CHECK ("memory_epoch" >= 0 AND "memory_revision" >= 0);
ALTER TABLE "portfolio_inquiries" ADD COLUMN "contact_id" UUID,
  ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "portfolio_inquiries_revision_check" CHECK ("revision" >= 0),
  ADD CONSTRAINT "portfolio_inquiries_contact_scope_fkey" FOREIGN KEY ("clinic_id", "contact_id")
    REFERENCES "patients" ("clinic_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
CREATE UNIQUE INDEX "portfolio_inquiries_contact_scope_key" ON "portfolio_inquiries" ("clinic_id", "contact_id", "id");
CREATE INDEX "portfolio_inquiries_contact_status_idx" ON "portfolio_inquiries" ("clinic_id", "contact_id", "status");
CREATE UNIQUE INDEX "conversation_turns_contact_scope_key" ON "conversation_turns" ("clinic_id", "conversation_id", "contact_id", "id");

CREATE TABLE "customer_memory_facts" (
  "id" UUID PRIMARY KEY, "clinic_id" UUID NOT NULL, "contact_id" UUID NOT NULL,
  "inquiry_id" UUID, "conversation_id" UUID NOT NULL, "source_turn_id" UUID NOT NULL,
  "field" TEXT NOT NULL, "value" JSONB, "provenance" TEXT NOT NULL, "source_spans" JSONB NOT NULL,
  "observed_at" TIMESTAMPTZ(3) NOT NULL, "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "valid_until" TIMESTAMPTZ(3), "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "superseded_by_id" UUID,
  "revision" INTEGER NOT NULL, "memory_epoch" INTEGER NOT NULL, "idempotency_key" TEXT NOT NULL,
  CONSTRAINT "memory_facts_contact_fkey" FOREIGN KEY ("clinic_id","contact_id")
    REFERENCES "patients" ("clinic_id","id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "memory_facts_inquiry_fkey" FOREIGN KEY ("clinic_id","contact_id","inquiry_id")
    REFERENCES "portfolio_inquiries" ("clinic_id","contact_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT "memory_facts_turn_fkey" FOREIGN KEY ("clinic_id","conversation_id","contact_id","source_turn_id")
    REFERENCES "conversation_turns" ("clinic_id","conversation_id","contact_id","id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "memory_facts_state_check" CHECK ("status" IN ('ACTIVE','CONFLICT','SUPERSEDED','RETRACTED')),
  CONSTRAINT "memory_facts_value_check" CHECK (("status" = 'RETRACTED' AND "value" IS NULL) OR ("status" <> 'RETRACTED' AND "value" IS NOT NULL)),
  CONSTRAINT "memory_facts_revision_check" CHECK ("revision" >= 0 AND "memory_epoch" >= 0),
  CONSTRAINT "memory_facts_scope_check" CHECK (
    ("field" IN ('customerName','businessName','language','role','contactPreference') AND "inquiry_id" IS NULL)
    OR ("field" IN ('budget','requirement','timeline','customerClaimedQuote') AND "inquiry_id" IS NOT NULL)
  ),
  CONSTRAINT "memory_facts_provenance_check" CHECK ("provenance" IN ('CUSTOMER_STATED','OWNER_CONFIRMED','PROVIDER_PROFILE'))
);
CREATE UNIQUE INDEX "memory_facts_contact_scope_key" ON "customer_memory_facts" ("clinic_id","contact_id","id");
ALTER TABLE "customer_memory_facts" ADD CONSTRAINT "memory_facts_supersession_fkey"
  FOREIGN KEY ("clinic_id","contact_id","superseded_by_id") REFERENCES "customer_memory_facts" ("clinic_id","contact_id","id")
  ON DELETE NO ACTION ON UPDATE NO ACTION,
  ADD CONSTRAINT "memory_facts_supersession_check" CHECK ("superseded_by_id" IS NULL OR "superseded_by_id" <> "id");
CREATE UNIQUE INDEX "memory_facts_idempotency_key" ON "customer_memory_facts" ("clinic_id","contact_id","idempotency_key");
CREATE INDEX "memory_facts_contact_status_idx" ON "customer_memory_facts" ("clinic_id","contact_id","status","field");
-- Active singleton contact and objective fields; requirements are multivalued.
CREATE UNIQUE INDEX "memory_facts_active_contact_singleton" ON "customer_memory_facts" ("clinic_id","contact_id","field")
  WHERE "status" = 'ACTIVE' AND "inquiry_id" IS NULL;
CREATE UNIQUE INDEX "memory_facts_active_objective_singleton" ON "customer_memory_facts" ("clinic_id","contact_id","inquiry_id","field")
  WHERE "status" = 'ACTIVE' AND "inquiry_id" IS NOT NULL AND "field" <> 'requirement';

CREATE TABLE "customer_memory_tombstones" (
  "id" UUID PRIMARY KEY, "clinic_id" UUID NOT NULL, "contact_id" UUID NOT NULL,
  "field" TEXT, "inquiry_id" UUID, "source_watermark" TIMESTAMPTZ(3) NOT NULL,
  "memory_epoch" INTEGER NOT NULL, "actor_kind" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "memory_tombstones_contact_fkey" FOREIGN KEY ("clinic_id","contact_id")
    REFERENCES "patients" ("clinic_id","id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "memory_tombstones_inquiry_fkey" FOREIGN KEY ("clinic_id","contact_id","inquiry_id")
    REFERENCES "portfolio_inquiries" ("clinic_id","contact_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT "memory_tombstones_actor_check" CHECK ("actor_kind" IN ('OWNER','CUSTOMER')),
  CONSTRAINT "memory_tombstones_epoch_check" CHECK ("memory_epoch" > 0)
);
CREATE INDEX "memory_tombstones_epoch_idx" ON "customer_memory_tombstones" ("clinic_id","contact_id","memory_epoch");

CREATE UNIQUE INDEX "conversation_turn_inputs_scope_key" ON "conversation_turn_inputs" ("clinic_id","conversation_id","turn_id","message_id");

CREATE TABLE "response_obligations" (
  "id" UUID PRIMARY KEY, "clinic_id" UUID NOT NULL, "contact_id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL, "source_turn_id" UUID NOT NULL, "inquiry_id" UUID,
  "source_span_id" TEXT NOT NULL, "source_message_id" UUID NOT NULL,
  "start_utf16" INTEGER NOT NULL, "end_utf16" INTEGER NOT NULL,
  "kind" TEXT NOT NULL, "state" TEXT NOT NULL DEFAULT 'OPEN',
  "resolution_evidence" JSONB, "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "response_obligations_turn_fkey" FOREIGN KEY ("clinic_id","conversation_id","contact_id","source_turn_id")
    REFERENCES "conversation_turns" ("clinic_id","conversation_id","contact_id","id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "response_obligations_input_fkey" FOREIGN KEY ("clinic_id","conversation_id","source_turn_id","source_message_id")
    REFERENCES "conversation_turn_inputs" ("clinic_id","conversation_id","turn_id","message_id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "response_obligations_offsets_check" CHECK ("start_utf16" >= 0 AND "end_utf16" >= "start_utf16"),
  CONSTRAINT "response_obligations_inquiry_fkey" FOREIGN KEY ("clinic_id","contact_id","inquiry_id")
    REFERENCES "portfolio_inquiries" ("clinic_id","contact_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT "response_obligations_state_check" CHECK ("state" IN ('OPEN','PLANNED','DISPATCHED','RESOLVED','CAPTURED_FOR_OWNER','DELIVERY_FAILED_NEEDS_RECOVERY','SUPERSEDED')),
  CONSTRAINT "response_obligations_resolution_check" CHECK ("state" NOT IN ('RESOLVED','SUPERSEDED') OR "resolution_evidence" IS NOT NULL)
);
CREATE UNIQUE INDEX "response_obligations_source_key" ON "response_obligations" ("clinic_id","source_turn_id","source_span_id");
CREATE INDEX "response_obligations_contact_state_idx" ON "response_obligations" ("clinic_id","contact_id","state","created_at");
