ALTER TABLE "portfolio_lead_analysis_cursors"
  ADD COLUMN "retry_watermark" TIMESTAMPTZ(3),
  ADD COLUMN "retry_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "provider_blocked_until" TIMESTAMPTZ(3),
  ADD CONSTRAINT "portfolio_lead_retry_count_range" CHECK ("retry_count" BETWEEN 0 AND 3);
