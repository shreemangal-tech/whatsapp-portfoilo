CREATE TEMP TABLE "_effective_doctor_service_fees" AS
SELECT
  ds."doctor_id",
  ds."service_id",
  COALESCE(ds."fee_override_minor", s."fee_minor", d."consultation_fee_minor") AS "effective_fee_minor"
FROM "doctor_services" ds
JOIN "services" s ON s."id" = ds."service_id"
JOIN "doctors" d ON d."id" = ds."doctor_id";

CREATE TEMP TABLE "_service_fee_baselines" AS
SELECT
  s."id" AS "service_id",
  COALESCE(
    s."fee_minor",
    MIN(e."effective_fee_minor")
  ) AS "baseline_fee_minor"
FROM "services" s
LEFT JOIN "_effective_doctor_service_fees" e ON e."service_id" = s."id"
GROUP BY s."id", s."fee_minor";

UPDATE "services" s
SET "fee_minor" = b."baseline_fee_minor"
FROM "_service_fee_baselines" b
WHERE s."id" = b."service_id"
  AND s."fee_minor" IS DISTINCT FROM b."baseline_fee_minor";

UPDATE "doctor_services" ds
SET "fee_override_minor" = CASE
  WHEN e."effective_fee_minor" = b."baseline_fee_minor" THEN NULL
  ELSE e."effective_fee_minor"
END
FROM "_effective_doctor_service_fees" e
JOIN "_service_fee_baselines" b ON b."service_id" = e."service_id"
WHERE ds."doctor_id" = e."doctor_id"
  AND ds."service_id" = e."service_id";

DROP TABLE "_service_fee_baselines";
DROP TABLE "_effective_doctor_service_fees";
