-- Add a bounded renewal origin without rewriting the preceding turn migration.
ALTER TABLE "conversation_turns" ADD COLUMN "lease_claimed_at" TIMESTAMPTZ(3);
UPDATE "conversation_turns" SET "lease_claimed_at" =
  LEAST("updated_at", "lease_expires_at" - interval '1 millisecond')
WHERE "status" = 'CLAIMED';
ALTER TABLE "conversation_turns" ADD CONSTRAINT "conversation_turns_lease_origin_check" CHECK (
  ("status" = 'CLAIMED' AND "lease_claimed_at" IS NOT NULL AND "lease_expires_at" > "lease_claimed_at")
  OR ("status" <> 'CLAIMED' AND "lease_claimed_at" IS NULL)
);
