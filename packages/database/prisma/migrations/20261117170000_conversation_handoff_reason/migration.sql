CREATE TYPE "ConversationHandoffReason" AS ENUM (
  'OWNER_REQUESTED',
  'INQUIRY_SUBMITTED',
  'BOOKING_CHANGE_HELP',
  'AI_FALLBACK',
  'MANUAL_TAKEOVER'
);

ALTER TABLE conversations
  ADD COLUMN handoff_reason "ConversationHandoffReason";
