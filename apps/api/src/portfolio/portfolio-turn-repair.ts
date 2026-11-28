import { hasCompoundCustomerRequest } from './portfolio-request-coverage.js';
import { looksLikeQuestion } from './portfolio-inquiry-flow.js';
import type { CustomerMemory } from './portfolio-turn-planner.service.js';
import { isNaturalBookingRequest } from './portfolio-booking-preference.js';

const projectDescription =
  /^(?:(?:a|an|new|business|personal|portfolio|company|mobile|online|e-?commerce)\s+)*(?:web\s?site|site|app|application|store)(?:\s+for\s+(?:my|our)\s+business)?$/iu;

/** Recognize a standalone question about the customer's previously shared project. */
export function isSavedRequirementQuestion(message: string): boolean {
  return /^(?:(?:do you (?:know|remember)|can you tell me)\s+(?:what|which)\s+(?:(?:kind|type)\s+of\s+)?(?:project|site|website|app|application|store|requirements?)\s+(?:i|we)\s+(?:want|asked for)|(?:what|which)\s+(?:project|requirements?)\s+did\s+(?:i|we)\s+(?:share|mention))[?.!\s]*$/iu.test(
    message,
  );
}

/** A project requirement must not absorb a separate company-identity clause. */
export function cleanProjectRequirement(value: string): string {
  return value
    .replace(
      /\s+(?:(?:and|but)\s+)?(?:my|our)\s+(?:business|company)(?:\s+name)?\s+is\b.*$/iu,
      '',
    )
    .replace(/\s+(?:and|but)\s+(?:my|our)\b.*$/iu, '')
    .trim();
}

/**
 * Narrow, source-verified recovery when AI planning is unavailable.
 * This is NOT a keyword-based business intent router: only explicit
 * customer self-identification can produce a durable customer fact.
 */
export function extractExplicitCustomerFacts(
  message: string,
  sourceMessageId: string,
  providerBusinessName?: string,
  awaitingProjectDetails = false,
): CustomerMemory {
  const result: CustomerMemory = {};
  if (!sourceMessageId || message.length > 600) return result;
  const providerNormalized = providerBusinessName
    ?.normalize('NFKC')
    .toLocaleLowerCase('en')
    .replace(/\s+/gu, ' ')
    .trim();

  const capture = (pattern: RegExp, field: 'businessName' | 'customerName') => {
    const match = pattern.exec(message);
    if (!match?.[1]) return;
    const rawClause = message.slice(match.index);
    const clauseEnd = rawClause.search(/[\n,.;!]/u);
    const clause =
      clauseEnd >= 0 ? rawClause.slice(0, clauseEnd + 1) : rawClause;
    if (
      /[?？]/u.test(clause) ||
      /\b(?:what|why|how|who|which|kya|kaise|kyu|kyon)\b|क्या|कैसे|क्यों/iu.test(
        clause,
      )
    ) {
      return;
    }
    const value = match[1]
      .trim()
      .replace(/\s+(?:and|but)\s+(?:i|we|my|our)\b.*$/iu, '')
      .replace(/[\s,.;!?]+$/gu, '')
      .trim();
    const normalizedValue = value
      .normalize('NFKC')
      .toLocaleLowerCase('en')
      .replace(/\s+/gu, ' ')
      .trim();
    if (
      value.length < 2 ||
      value.length > 120 ||
      !/[\p{L}]/u.test(value) ||
      value.includes('@') ||
      /https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\d{6,}/iu.test(value) ||
      /^(?:not|never|no|nahi|nahin|nhi)\b|\b(?:nahi|nahin|nhi)\s*$|नहीं|मत/iu.test(
        value,
      ) ||
      /^(?:not sure|unknown|none|no|yes|tomorrow|today|appointment|meeting)$/iu.test(
        value,
      ) ||
      (field === 'businessName' &&
        Boolean(providerNormalized) &&
        normalizedValue === providerNormalized)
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
      /\b(?:mer[aei]|hamar[aei])\s+(?:business|company)(?:\s+ka)?\s+na(?:me|am)(?:\s+(?:is|hai))?\s+([^\n,.;!?]+?)(?=\s+(?:hai|and|aur|but)\b|[\n,.;!?]|$)/iu,
      'businessName',
    );
  }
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
        // "I want a fintech website my business is Typological" contains
        // two separate facts, even without "and" between the clauses.
        .replace(
          /\s+(?:(?:and|but)\s+)?(?:my|our)\s+(?:business|company)(?:\s+name)?\s+is\b.*$/iu,
          '',
        )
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
  // A first-person reference describes the customer's desired result, even
  // before they give a company name. Keep the original words as evidence.
  if (
    !result.requirement &&
    !hasCompoundCustomerRequest(message) &&
    !looksLikeQuestion(message)
  ) {
    const statement = message
      .trim()
      .replace(/^(?:ok(?:ay)?|yes|sure)[,\s]+/iu, '')
      .replace(/[.!]+$/u, '')
      .trim();
    const requirement =
      /^(?:(?:i|we)\s+(?:want|need|would like)|(?:i(?:\s+am|['’]m)|we(?:\s+are|['’]re))\s+(?:(?:looking|searching)\s+for|interested\s+in))\s+(.+)$/iu.exec(
        statement,
      )?.[1] ??
      /^(?:mujhe|humein|hume|humko|mujhko)\s+(.+?)\s+(?:banwan[ai]|banan[ai]|chahiye)(?:\s+(?:h|hai))?$/iu.exec(
        statement,
      )?.[1] ??
      (awaitingProjectDetails && projectDescription.test(statement)
        ? statement
        : undefined);
    if (
      requirement &&
      requirement.length <= 160 &&
      (projectDescription.test(requirement) ||
        /\S\s+(?:like|similar to|styled after|type(?: of)?|style|jais[aei])\s+\S|\b(?:site|website|store)\s+of\s+\S|\b(?:e-?commerce|online shopping)\s+(?:site|website|store)\b/iu.test(
          requirement,
        )) &&
      !/^(?:to\s|information\b|details\b|(?:a\s+)?(?:list|overview|summary|copy)\s+of\b)|\b(?:price|pricing|quote|cost|estimate|discount|kitn[aei]|how|whether|not|nahi|nahin)\b|[@?:;]|\d{6,}/iu.test(
        requirement,
      )
    ) {
      result.requirement = { value: requirement, source: sourceMessageId };
    }
  }
  return result;
}

/**
 * Resolve an answer ONLY when the bot has a persisted meeting offer.
 * A bare "yes" must never create a booking in a context-free conversation.
 * Explicit requests without an offer are handled by the booking intent path.
 */
export function meetingOfferDecision(
  message: string,
): 'ACCEPT' | 'DECLINE' | null {
  const input = message
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/gu, '')
    .replace(/\s+/gu, ' ');
  if (!input || input.length > 180) return null;
  if (
    /^(?:no|no thanks|not now|maybe later|later|nahin|nahi|abhi nahi|नहीं|अभी नहीं|नहीं धन्यवाद)$/u.test(
      input,
    )
  )
    return 'DECLINE';
  if (
    /\b(?:not|never|don['’]?t|cancel(?:lation|l?ed|l?ing)?|reschedul(?:e[ds]?|ing)|change[ds]?|mov(?:e[ds]?|ing)|but|nahi|nahin)\b|नहीं|मत/u.test(
      input,
    )
  )
    return null;
  if (
    isNaturalBookingRequest(input) ||
    /^(?:yes|yeah|yep|sure|okay|ok|please do|go ahead|haan|han|ha|ji|haan ji|bilkul|हाँ|हां|जी|बिल्कुल)(?:[, ]+(?:please|thanks|thank you|let's do it))?$/u.test(
      input,
    ) ||
    /^(?:yes|haan|हाँ|sure)[, ]+(?:i |we )?(?:want|need|would like)(?: to (?:request|book|schedule|have))? (?:a |an )?(?:meeting|appointment|call|consultation)\b.*$/u.test(
      input,
    )
  )
    return 'ACCEPT';
  return null;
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
