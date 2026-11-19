-- Compiled intent metadata is derived from currently published owner knowledge.
-- It is never a source of business truth or a substitute for approved FAQs.
ALTER TABLE "portfolio_assistants"
ADD COLUMN "intent_catalog_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
ADD COLUMN "business_instructions" TEXT NOT NULL DEFAULT '';
