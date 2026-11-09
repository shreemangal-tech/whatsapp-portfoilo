-- SAAS-006: activate persisted staff permissions and retire legacy clinic ADMIN memberships.
-- Existing ADMIN access is preserved as explicit RECEPTIONIST permission grants before
-- the role is changed. The enum value remains temporarily for migration compatibility,
-- but the database prevents new ADMIN memberships from being created.

WITH legacy_admin_grants(permission_key) AS (
  VALUES
    ('CLINIC_UPDATE'),
    ('DOCTOR_WRITE'),
    ('SERVICE_WRITE'),
    ('SCHEDULE_WRITE'),
    ('DASHBOARD_READ'),
    ('AUDIT_READ')
)
INSERT INTO "staff_permissions" (
  "id",
  "clinic_id",
  "clinic_user_id",
  "permission_key",
  "allowed",
  "created_at",
  "updated_at"
)
SELECT
  md5(cu."id"::text || ':' || grants.permission_key)::uuid,
  cu."clinic_id",
  cu."id",
  grants.permission_key,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "clinic_users" cu
CROSS JOIN legacy_admin_grants grants
WHERE cu."role" = 'ADMIN'
ON CONFLICT ("clinic_user_id", "permission_key")
DO UPDATE SET
  "allowed" = EXCLUDED."allowed",
  "updated_at" = CURRENT_TIMESTAMP;

UPDATE "clinic_users"
SET "role" = 'RECEPTIONIST'
WHERE "role" = 'ADMIN';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "clinic_users" WHERE "role" = 'ADMIN') THEN
    RAISE EXCEPTION 'SAAS-006 legacy ADMIN migration left ADMIN memberships behind';
  END IF;
END
$$;

ALTER TABLE "clinic_users"
  ADD CONSTRAINT "clinic_users_no_legacy_admin"
  CHECK ("role" <> 'ADMIN');
