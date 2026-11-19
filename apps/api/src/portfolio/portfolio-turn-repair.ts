import type { CustomerMemory } from './portfolio-turn-planner.service.js';

/**
 * Narrow, source-verified recovery when AI planning is unavailable.
 * This is NOT a keyword-based business intent router: only explicit
 * customer self-identification can produce a durable customer fact.
 */
export function extractExplicitCustomerFacts(
  message: string,
  sourceMessageId: string,
): CustomerMemory {
  const result: CustomerMemory = {};
  if (!sourceMessageId || message.length > 600) return result;

  const capture = (pattern: RegExp, field: 'businessName' | 'customerName') => {
    const match = pattern.exec(message);
    if (!match?.[1]) return;
    const value = match[1]
      .trim()
      .replace(/\s+(?:and|but)\s+(?:i|we|my|our)\b.*$/iu, '')
      .replace(/[\s,.;!?]+$/gu, '')
      .trim();
    if (
      value.length < 2 ||
      value.length > 120 ||
      !/[\p{L}]/u.test(value) ||
      value.includes('@') ||
      /https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\d{6,}/iu.test(value) ||
      /^(?:not sure|unknown|none|no|yes|tomorrow|today|appointment|meeting)$/iu.test(
        value,
      )
    )
      return;
    result[field] = { value, source: sourceMessageId };
  };
  capture(
    /\b(?:my|our)\s+(?:(?:business|company)\s+name|company|business)(?:\s+is\b|\s*[:=])\s*([^\n,.;!?]+)/iu,
    'businessName',
  );
  if (!result.businessName) {
    capture(
      /\b(?:business|company)\s+name(?:\s+is\b|\s*[:=])\s*([^\n,.;!?]+)/iu,
      'businessName',
    );
  }
  capture(/\bmy\s+name(?:\s+is\b|\s*[:=])\s*([^\n,.;!?]+)/iu, 'customerName');
  // With explicitly identified business context, retain the customer's own
  // project requirement as an assertion, not as a business service claim.
  if (result.businessName) {
    const requirement =
      /\b(?:i|we)\s+(?:want|need|(?:am|are)\s+looking\s+for)\s+([^,.;!?\n]+)/iu
        .exec(message)?.[1]
        ?.trim()
        .replace(/\s+(?:and|but)\s+(?:my|our)\b.*$/iu, '')
        .trim();
    if (
      requirement &&
      requirement.length > 3 &&
      requirement.length <= 160 &&
      !requirement.includes('@') &&
      !/https?:\/\/|\d{6,}/iu.test(requirement)
    ) {
      result.requirement = { value: requirement, source: sourceMessageId };
    }
  }
  return result;
}

/** A courtesy close is not a new question, business action or invitation to restart a form. */
export function isSimpleCourtesyClose(text: string): boolean {
  return (
    text.length <= 80 &&
    /^(?:(?:ok(?:ay)?|alright|fine)[,\s]*)?(?:thanks|thank you|thx|shukriya|dhanyavaad)[.!\s]*$/iu.test(
      text.trim(),
    )
  );
}

/** Never silently interpret incompatible human time descriptions as availability. */
export function conflictingMeridiemPrompt(text: string): string | null {
  const input = text.normalize('NFKC').toLowerCase();
  const morning = /\b(?:morning|subah)\b|सुबह/u.test(input);
  const afternoon = /\b(?:afternoon|dopahar)\b|दोपहर/u.test(input);
  const evening = /\b(?:evening|shaam|sham)\b|शाम/u.test(input);
  const am = /\b\d{1,2}(?::\d{2})?\s*a\.?m\.?\b/iu.test(input);
  const pm = /\b\d{1,2}(?::\d{2})?\s*p\.?m\.?\b/iu.test(input);
  if (
    (morning && pm) ||
    (afternoon && am) ||
    (evening && am) ||
    (morning && afternoon) ||
    (morning && evening)
  ) {
    return [
      'You mentioned two different times of day.',
      'Please confirm one exact date and time (for example, tomorrow at 11 AM or tomorrow at 1 PM).',
      'Your meeting is not confirmed yet.',
    ].join(' ');
  }
  return null;
}
