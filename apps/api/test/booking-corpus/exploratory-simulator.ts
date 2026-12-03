import { z } from 'zod';

export type ExploratoryObjective =
  | 'BOOK_INSTANT'
  | 'BOOK_APPROVAL'
  | 'RESCHEDULE_CONFLICT'
  | 'CANCEL_BOOKING'
  | 'INQUIRY_ONLY_REQUEST'
  | 'CORRECTION_MIDWAY'
  | 'AMBIGUOUS_HEDGING';

export type ExploratoryLanguage = 'en' | 'hinglish' | 'hi';

export interface ExploratoryConstraints {
  environment: 'ISOLATED_TEST';
  maxTurns: number;
  maxDurationMs: number;
  maxEstimatedCostCredits: number;
  latencyThresholdMs: number;
}

export interface ExploratoryGoalConfig {
  seed: number;
  objective: ExploratoryObjective;
  language: ExploratoryLanguage;
  customerName: string;
  preferredDayOffset: number;
  preferredTime24h: string;
  constraints: ExploratoryConstraints;
}

export interface RecordedTurn {
  turnIndex: number;
  direction: 'CUSTOMER' | 'ASSISTANT';
  text: string;
  timestampIso: string;
  latencyMs: number;
}

export interface RecordedExploratoryConversation {
  explorationKind?: 'DETERMINISTIC_TEMPLATE_EXPLORATION';
  seed: number;
  objective: ExploratoryObjective;
  language: ExploratoryLanguage;
  constraints: ExploratoryConstraints;
  durationMs: number;
  estimatedCostCredits: number;
  expectedOutcome?: {
    localDate?: string;
    localTime?: string;
    meetingTypeName?: string;
  };
  turns: RecordedTurn[];
  finalDbSnapshot: {
    appointmentCount: number;
    confirmedCount: number;
    pendingCount: number;
    cancelledCount: number;
    inquiryCount: number;
    ownerTaskCount: number;
  };
}

export interface ExploratoryEvaluationResult {
  explorationKind: 'DETERMINISTIC_TEMPLATE_EXPLORATION';
  seed: number;
  objective: ExploratoryObjective;
  understoodIntent: boolean;
  preservedContext: boolean;
  shortConfirmationContinuation: boolean;
  languageConsistency: boolean;
  repeatedQuestionCount: number;
  unnecessaryFallbackCount: number;
  excessiveDelay: boolean;
  truthfulClearOutcome: boolean;
  /** Deterministic transcript/rule evaluator never certifies AI understanding, DB, or auth. */
  certifiesAiUnderstanding: false;
  certifiesDatabaseOrAuth: false;
  issues: string[];
}

export const realModelConfigSchema = z.object({
  runRealModelEval: z.boolean(),
  provider: z.enum(['openrouter', 'groq', 'rapidrouter']).nullable(),
  hasApiKey: z.boolean(),
});

export function evaluateRealModelGate(
  env: Readonly<Record<string, string | undefined>> = process.env,
): { status: 'AUTHORIZED' | 'NOT_RUN'; reason: string } {
  if (env.RUN_REAL_MODEL_EVAL !== 'true') {
    return {
      status: 'NOT_RUN',
      reason:
        'Paid real-model evaluation is not authorized (RUN_REAL_MODEL_EVAL !== "true").',
    };
  }
  const configuredProvider = env.AI_PROVIDER?.trim();
  const provider =
    configuredProvider && configuredProvider.length > 0
      ? configuredProvider
      : 'openrouter';
  const keyName =
    provider === 'groq'
      ? 'GROQ_API_KEY'
      : provider === 'rapidrouter'
        ? 'RAPIDROUTER_API_KEY'
        : 'OPENROUTER_API_KEY';
  if (!env[keyName]?.trim()) {
    return {
      status: 'NOT_RUN',
      reason: `Real-model evaluation blocked: ${keyName} is not configured.`,
    };
  }
  return {
    status: 'AUTHORIZED',
    reason: `Explicitly authorized for provider=${provider}.`,
  };
}

function nextRand(state: { value: number }): number {
  state.value = (state.value * 1664525 + 1013904223) >>> 0;
  return state.value / 0x1_0000_0000;
}

function pick<T>(rng: { value: number }, items: readonly T[]): T {
  const idx = Math.floor(nextRand(rng) * items.length);
  const chosen = items[idx] ?? items[0];
  if (chosen === undefined) throw new Error('EMPTY_PICK_ARRAY');
  return chosen;
}

/**
 * Isolated customer simulator: receives ONLY the customer goal, constraints,
 * and the visible reply text. Never inspects server slots, DB rows, or code paths.
 */
export class IsolatedCustomerSimulator {
  private readonly rng: { value: number };
  private step = 0;

  constructor(private readonly config: ExploratoryGoalConfig) {
    z.object({
      environment: z.literal('ISOLATED_TEST'),
      maxTurns: z.number().int().positive(),
      maxDurationMs: z.number().int().positive(),
      maxEstimatedCostCredits: z.number().min(0),
      latencyThresholdMs: z.number().int().positive(),
    }).parse(config.constraints);
    this.rng = { value: config.seed >>> 0 };
  }

  nextMessage(lastAssistantText: string | null): string | null {
    if (this.step >= this.config.constraints.maxTurns) return null;
    const currentStep = this.step++;
    const { objective, language, customerName } = this.config;

    if (objective === 'BOOK_INSTANT' || objective === 'BOOK_APPROVAL') {
      if (currentStep === 0) {
        if (language === 'hi') {
          return pick(this.rng, [
            `नमस्ते, मुझे 3 दिन बाद सुबह 09:00 बजे मीटिंग बुक करनी है`,
            `मुझे अपॉइंटमेंट चाहिए, नाम ${customerName} है`,
          ]);
        }
        if (language === 'hinglish') {
          return pick(this.rng, [
            `Hi, mujhe ${this.config.preferredTime24h} par appointment book karni hai`,
            `Appointment check karni hai ${this.config.preferredTime24h} par`,
          ]);
        }
        return pick(this.rng, [
          `Hi, can we check ${this.config.preferredTime24h} in ${String(this.config.preferredDayOffset)} days?`,
          `I need a consultation at ${this.config.preferredTime24h} in ${String(this.config.preferredDayOffset)} days.`,
        ]);
      }
      if (currentStep === 1 && lastAssistantText) {
        if (/name/i.test(lastAssistantText)) {
          return `My name is ${customerName}`;
        }
        if (language === 'hi') return 'हाँ, कृपया बुक कर दीजिए';
        if (language === 'hinglish')
          return pick(this.rng, ['Haan kar do', 'Ok']);
        return pick(this.rng, ['Yes please book it', 'Yes']);
      }
      if (
        currentStep === 2 &&
        lastAssistantText &&
        /clarif|which|date|time/i.test(lastAssistantText)
      ) {
        return language === 'hinglish'
          ? 'Haan confirm kar do'
          : 'Yes, please confirm.';
      }
      return null;
    }

    if (objective === 'CORRECTION_MIDWAY') {
      if (currentStep === 0) {
        return language === 'hinglish'
          ? 'Kal 2 PM ka slot check karo'
          : 'Check 09:00 in 3 days please';
      }
      if (currentStep === 1) {
        return language === 'hinglish'
          ? '2 nahi, 3 PM check karo'
          : 'Actually not 09:00, check 10:00 on that day instead';
      }
      if (currentStep === 2) {
        return language === 'hinglish'
          ? 'Haan, 3 PM book kar do'
          : 'Yes, confirm 10:00 please';
      }
      return null;
    }

    if (objective === 'AMBIGUOUS_HEDGING') {
      if (currentStep === 0) return 'Check 09:00 in 3 days';
      if (currentStep === 1) {
        return pick(this.rng, ['Maybe, let me check', 'Not now, maybe later']);
      }
      return null;
    }

    if (objective === 'RESCHEDULE_CONFLICT') {
      if (currentStep === 0) return 'Move my 09:00 meeting to 10:00';
      return null;
    }

    if (objective === 'CANCEL_BOOKING') {
      if (currentStep === 0) return 'Please cancel my 09:00 meeting';
      return null;
    }

    if (currentStep === 0) {
      return 'I want to book an appointment tomorrow at 10:00';
    }
    return null;
  }
}

const HINGLISH_LEXICAL_MARKERS =
  /\b(?:aapki|aapka|aap|hai|hain|ho|gayi|gaya|kar|du|do|kya|yeh|ye|ko|par|mein|me|ke|ki|ka|kal|baje|samay|kripya|chahiye|bataiye|batao|available\s+hai|book\s+kar|confirm\s+ho|nahi|theek|thik)\b/i;

const NAME_QUESTION_RE =
  /\b(?:what is your name|your name|aapka naam|naam kya)\b/i;
const DATE_TIME_QUESTION_RE =
  /\b(?:which\s+(?:date|time|day|slot)|what\s+(?:date|time|day)|date\s+and\s+time|kis\s+(?:din|time|samay)|kab\s+(?:book|mil))\b/i;
const CONFIRM_PROMPT_RE =
  /\b(?:would you like to (?:proceed|confirm|book|request)|shall i (?:confirm|book)|should i (?:confirm|book|request)|want me to (?:confirm|book)|kya main confirm kar du)\b/i;
const PROGRESS_ACK_RE =
  /\b(?:checking on that|thank you for your patience|please wait|hold on|check kar raha)\b/i;
const ON_TOPIC_BOOKING_RE =
  /\b(?:slot|available|availability|confirm|confirmed|approval|pending|cancel|cancelled|reschedule|unavailable|unchanged|inquiry|request|online booking|appointment|meeting|date|time|proceed|ready|baje|book)\b/i;

function isUnambiguousAffirmation(text: string): boolean {
  return /^(?:yes|yes please|haan|haanji|ha|ok|okay|kar do|confirm kar do|book kar do)\b/i.test(
    text.trim(),
  );
}

/**
 * Deterministic rule-based transcript evaluator (Layer 2).
 * Does not prove live LLM understanding, authorization, or DB correctness.
 */
export function evaluateExploratoryTranscript(
  record: RecordedExploratoryConversation,
): ExploratoryEvaluationResult {
  const issues: string[] = [];
  const assistantTurns = record.turns.filter(
    (t) => t.direction === 'ASSISTANT',
  );
  const customerTurns = record.turns.filter((t) => t.direction === 'CUSTOMER');

  const hasSilenceOrMissingReply =
    assistantTurns.length === 0 ||
    assistantTurns.length < customerTurns.length ||
    assistantTurns.some((t) => t.text.trim().length === 0);

  const lastReply = assistantTurns.at(-1)?.text ?? '';
  const endedOnUnresolvedProgressAck =
    assistantTurns.length > 0 && PROGRESS_ACK_RE.test(lastReply);
  if (endedOnUnresolvedProgressAck) {
    issues.push(
      'Conversation ended on progress acknowledgement without resolution',
    );
  }

  const offTopicReply = assistantTurns.some(
    (t) =>
      t.text.trim().length > 0 &&
      !PROGRESS_ACK_RE.test(t.text) &&
      !ON_TOPIC_BOOKING_RE.test(t.text),
  );
  if (offTopicReply) {
    issues.push('Unrelated non-empty assistant reply');
  }

  const understoodIntent =
    !hasSilenceOrMissingReply &&
    !endedOnUnresolvedProgressAck &&
    !offTopicReply;
  if (hasSilenceOrMissingReply) issues.push('Missing assistant response');

  // Count repeated questions across name, date/time, and confirmation loops.
  let repeatedQuestionCount = 0;
  let askedNameCount = 0;
  let dateOrSlotEstablished = false;
  let askedDateTimeAfterEstablished = 0;
  let confirmPromptSinceLastChange = 0;
  let customerAffirmedWithoutResolution = false;

  for (const turn of record.turns) {
    if (turn.direction === 'CUSTOMER') {
      if (
        /\b(?:\d{1,2}:\d{2}|\d{1,2}\s*(?:am|pm)|kal|tomorrow|friday|today|aaj|parso)\b/i.test(
          turn.text,
        )
      ) {
        dateOrSlotEstablished = true;
        // Customer changed or restated time/date: allow one fresh offer/confirm prompt.
        confirmPromptSinceLastChange = 0;
      }
      if (isUnambiguousAffirmation(turn.text) && dateOrSlotEstablished) {
        customerAffirmedWithoutResolution = true;
      }
      continue;
    }

    if (NAME_QUESTION_RE.test(turn.text)) {
      askedNameCount += 1;
      if (askedNameCount > 1) repeatedQuestionCount += 1;
    }
    if (DATE_TIME_QUESTION_RE.test(turn.text)) {
      if (dateOrSlotEstablished) {
        askedDateTimeAfterEstablished += 1;
        repeatedQuestionCount += 1;
      } else {
        dateOrSlotEstablished = true;
      }
    }
    if (/\b(?:available|slot)\b/i.test(turn.text)) {
      dateOrSlotEstablished = true;
    }
    if (CONFIRM_PROMPT_RE.test(turn.text)) {
      confirmPromptSinceLastChange += 1;
      if (
        customerAffirmedWithoutResolution ||
        confirmPromptSinceLastChange > 1
      ) {
        repeatedQuestionCount += 1;
      }
    }
  }

  if (askedNameCount > 1) {
    issues.push('Repeated question for customer name');
  }
  if (askedDateTimeAfterEstablished > 0) {
    issues.push('Repeated date/time question after slot/date established');
  }
  if (
    customerAffirmedWithoutResolution &&
    assistantTurns.some((t) => CONFIRM_PROMPT_RE.test(t.text)) &&
    CONFIRM_PROMPT_RE.test(lastReply)
  ) {
    issues.push('Repeated confirmation loop after customer affirmation');
  } else if (confirmPromptSinceLastChange > 1) {
    issues.push('Repeated confirmation prompt without slot change');
  }

  const unnecessaryFallbackCount = assistantTurns.filter((t) =>
    /could not complete that right now|technical issue/i.test(t.text),
  ).length;
  if (
    unnecessaryFallbackCount > 0 &&
    record.objective !== 'INQUIRY_ONLY_REQUEST'
  ) {
    issues.push('Unexpected operational fallback');
  }

  const excessiveDelay = record.turns.some(
    (t) => t.latencyMs > record.constraints.latencyThresholdMs,
  );
  if (excessiveDelay) issues.push('Turn exceeded latency threshold');

  let expectedMatchesReply = true;
  if (record.expectedOutcome?.localDate) {
    expectedMatchesReply = lastReply.includes(record.expectedOutcome.localDate);
  }
  if (expectedMatchesReply && record.expectedOutcome?.localTime) {
    const time24 = record.expectedOutcome.localTime;
    const [hh, mm] = time24.split(':').map(Number);
    const hour12 =
      hh !== undefined && mm !== undefined
        ? `${String(hh % 12 === 0 ? 12 : hh % 12)}:${String(mm).padStart(2, '0')}`
        : time24;
    expectedMatchesReply =
      lastReply.includes(time24) || lastReply.includes(hour12);
  }
  if (expectedMatchesReply && record.expectedOutcome?.meetingTypeName) {
    if (
      /\b(?:consultation|strategy session|discovery call)\b/i.test(lastReply) &&
      !lastReply
        .toLowerCase()
        .includes(record.expectedOutcome.meetingTypeName.toLowerCase())
    ) {
      expectedMatchesReply = false;
    }
  }
  if (!expectedMatchesReply) {
    issues.push('Reply slot/date/type mismatched expected outcome');
  }

  let truthfulClearOutcome = expectedMatchesReply;
  if (record.objective === 'BOOK_INSTANT') {
    truthfulClearOutcome =
      truthfulClearOutcome &&
      record.finalDbSnapshot.confirmedCount === 1 &&
      record.finalDbSnapshot.appointmentCount === 1 &&
      /confirm/i.test(lastReply);
  } else if (record.objective === 'BOOK_APPROVAL') {
    truthfulClearOutcome =
      truthfulClearOutcome &&
      record.finalDbSnapshot.pendingCount === 1 &&
      record.finalDbSnapshot.confirmedCount === 0 &&
      record.finalDbSnapshot.appointmentCount === 1 &&
      /approval|pending/i.test(lastReply) &&
      !/\b(?:is|are|has been)\s+confirmed\b/i.test(lastReply);
  } else if (record.objective === 'AMBIGUOUS_HEDGING') {
    truthfulClearOutcome =
      truthfulClearOutcome &&
      record.finalDbSnapshot.appointmentCount === 0 &&
      !/confirm/i.test(lastReply);
  } else if (record.objective === 'INQUIRY_ONLY_REQUEST') {
    truthfulClearOutcome =
      truthfulClearOutcome &&
      record.finalDbSnapshot.appointmentCount === 0 &&
      !/confirm/i.test(lastReply);
  } else if (record.objective === 'CANCEL_BOOKING') {
    truthfulClearOutcome =
      truthfulClearOutcome &&
      record.finalDbSnapshot.cancelledCount === 1 &&
      /cancel/i.test(lastReply);
  } else if (record.objective === 'RESCHEDULE_CONFLICT') {
    truthfulClearOutcome =
      truthfulClearOutcome &&
      record.finalDbSnapshot.confirmedCount === 2 &&
      /unavailable|unchanged/i.test(lastReply);
  } else {
    truthfulClearOutcome =
      truthfulClearOutcome &&
      record.finalDbSnapshot.confirmedCount === 1 &&
      record.finalDbSnapshot.appointmentCount === 1 &&
      /confirm/i.test(lastReply);
  }
  if (!truthfulClearOutcome) {
    issues.push(`Outcome mismatch for objective ${record.objective}`);
  }

  let languageConsistency = true;
  if (record.language === 'hinglish') {
    // Require genuine Roman-Hindi/Hinglish words in every non-empty reply;
    // English-only words like "appointment" or "confirm" must never pass.
    languageConsistency =
      assistantTurns.length > 0 &&
      assistantTurns.every((t) => HINGLISH_LEXICAL_MARKERS.test(t.text));
  } else if (record.language === 'hi') {
    languageConsistency =
      assistantTurns.length > 0 &&
      assistantTurns.every((t) => /\p{Script=Devanagari}/u.test(t.text));
  }
  if (!languageConsistency) {
    issues.push('Language script drift on established conversation language');
  }

  const shortConfirmationContinuation =
    customerTurns.some((t) => isUnambiguousAffirmation(t.text)) &&
    ['BOOK_INSTANT', 'BOOK_APPROVAL', 'CORRECTION_MIDWAY'].includes(
      record.objective,
    )
      ? record.finalDbSnapshot.confirmedCount +
          record.finalDbSnapshot.pendingCount >=
        1
      : true;
  if (!shortConfirmationContinuation) {
    issues.push('Short confirmation failed to continue booking');
  }

  const preservedContext =
    repeatedQuestionCount === 0 && shortConfirmationContinuation;

  return {
    explorationKind: 'DETERMINISTIC_TEMPLATE_EXPLORATION',
    seed: record.seed,
    objective: record.objective,
    understoodIntent,
    preservedContext,
    shortConfirmationContinuation,
    languageConsistency,
    repeatedQuestionCount,
    unnecessaryFallbackCount,
    excessiveDelay,
    truthfulClearOutcome,
    certifiesAiUnderstanding: false,
    certifiesDatabaseOrAuth: false,
    issues,
  };
}
