-- Incremental, retryable per-tenant compilation; owner configuration commits must never wait for AI.
ALTER TABLE "portfolio_assistants"
  ADD COLUMN "intent_index_requested_at" TIMESTAMPTZ(3),
  ADD COLUMN "intent_index_claimed_at" TIMESTAMPTZ(3),
  ADD COLUMN "intent_index_next_attempt_at" TIMESTAMPTZ(3),
  ADD COLUMN "intent_index_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "intent_index_work_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN "intent_index_last_error" VARCHAR(120);

-- Existing opted-in assistants are eligible for backfill without owner editing.
UPDATE "portfolio_assistants"
SET "intent_index_requested_at" = clock_timestamp(),
    "intent_index_next_attempt_at" = clock_timestamp()
WHERE "ai_enabled" = TRUE;

CREATE INDEX "portfolio_assistants_intent_index_due"
  ON "portfolio_assistants" ("intent_index_next_attempt_at", "intent_index_claimed_at")
  WHERE "intent_index_requested_at" IS NOT NULL;

-- Reserve actual output capacity for every model call, not a fixed reply-sized allowance.
ALTER TABLE "portfolio_ai_reply_attempts"
  ADD COLUMN "reserved_completion_tokens" INTEGER NOT NULL DEFAULT 760;
