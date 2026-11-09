-- Pending Clinic Owners create their password only after proving control of email.
ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;

-- Existing ACTIVE owners are trusted legacy accounts and must not be locked out.
UPDATE "users" AS "user"
SET "email_verified_at" = COALESCE("user"."email_verified_at", "user"."created_at")
WHERE "user"."status" = 'ACTIVE'
  AND "user"."email" IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM "clinic_users" AS "membership"
    WHERE "membership"."user_id" = "user"."id"
      AND "membership"."role" = 'OWNER'
      AND "membership"."status" = 'ACTIVE'
  );
