import type { Prisma } from '@clinic/database';
import { assistantGreeting } from './portfolio-contact-introduction.js';
import {
  businessBookingPolicySchema,
  defaultBusinessAssistantText,
  hasBookableTimings,
  type BusinessAssistantItem,
  type BusinessAssistantIntent,
} from '@clinic/contracts';

import {
  isNaturalBookingRequest,
  type BookingPreference,
} from './portfolio-booking-preference.js';

/**
 * Phase 4 deterministic business WhatsApp menu.
 * Pure message-to-intent adapter: no AI, database writes or second webhook.
 * The existing signed Meta webhook worker must call this only after tenant resolution.
 */
export type PortfolioMenuIntent = BusinessAssistantIntent;

export interface PortfolioMenuProfile {
  name: string;
  description?: string | null;
  website?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  ownerName?: string | null;
  bookingMode?: 'INSTANT' | 'OWNER_APPROVAL' | 'REQUEST_ONLY';
  bookableTimings?: boolean;
}
export interface PortfolioMenuMeetingType {
  id: string;
  name: string;
  durationMinutes: number;
  active: boolean;
}
export const publicBusinessSelect = {
  name: true,
  phone: true,
  email: true,
  timezone: true,
  portfolioProfile: {
    select: {
      ownerName: true,
      description: true,
      website: true,
      address: true,
      updatedAt: true,
    },
  },
  portfolioCalendar: { select: { policyJson: true, updatedAt: true } },
} satisfies Prisma.ClinicSelect;

export function publicBusinessView(
  business: Prisma.ClinicGetPayload<{ select: typeof publicBusinessSelect }>,
) {
  const { portfolioProfile, portfolioCalendar, name, phone, email } = business;
  const policy = businessBookingPolicySchema.safeParse(
    portfolioCalendar?.policyJson,
  );
  const parsedPolicy = policy.success ? policy.data : null;
  const bookable = hasBookableTimings(parsedPolicy);
  const profile: PortfolioMenuProfile = {
    ...portfolioProfile,
    name,
    phone,
    email,
    bookingMode: parsedPolicy ? parsedPolicy.mode : 'REQUEST_ONLY',
    bookableTimings: bookable,
  };
  return {
    profile,
    policy: parsedPolicy,
    bookable,
    timezone: parsedPolicy ? parsedPolicy.timezone : business.timezone,
    meetingTypes: parsedPolicy
      ? parsedPolicy.meetingTypes.filter(({ active }) => active)
      : [],
  };
}

export function isPortfolioAiQuestion(input: string): boolean {
  return (
    // The message parser and the Meta text transport both accept 4,096
    // characters. Keep AI routing aligned with that bound so long customer
    // requests cannot silently fall through to a canned workflow response.
    input.length <= 4096 &&
    !/^portfolio:/i.test(input.trim()) &&
    (input.match(/[\p{L}\p{M}]+/gu)?.length ?? 0) >= 2
  );
}

export function portfolioHandoffDueAt(
  requestedAt: Date,
  responseTargetMinutes: number | null | undefined,
): Date | null {
  return responseTargetMinutes == null
    ? null
    : new Date(requestedAt.getTime() + responseTargetMinutes * 60_000);
}

export const ownerReplyExpectation =
  'The business owner can reply in this chat. A response time is not guaranteed.';

export const inquiryStartPrompt =
  'What name should the business use for your inquiry? Reply MENU to exit.';

export interface PortfolioMenuReply {
  intent: PortfolioMenuIntent;
  text: string;
  choices: readonly { id: string; title: string }[];
  handoff: boolean;
  evidence?: { question: string; answer: string };
}

const CHOICES = [
  { id: 'portfolio:book', title: 'Meetings & timings' },
  { id: 'portfolio:services', title: 'Our Services' },
  { id: 'portfolio:info', title: 'Business Information' },
  { id: 'portfolio:owner', title: 'Talk to Owner' },
] as const;

const intents: Readonly<Record<string, PortfolioMenuIntent>> = {
  hi: 'WELCOME',
  hello: 'WELCOME',
  hey: 'WELCOME',
  menu: 'WELCOME',
  start: 'WELCOME',
  'portfolio:menu': 'WELCOME',
  '0': 'WELCOME',
  '1': 'BOOK',
  book: 'BOOK',
  appointment: 'BOOK',
  meeting: 'BOOK',
  meetings: 'BOOK',
  // Match the actual visible WhatsApp menu label and natural time requests.
  'meeting timings': 'BOOK',
  'meetings timings': 'BOOK',
  'meeting and timings': 'BOOK',
  'meetings and timings': 'BOOK',
  'appointment timings': 'BOOK',
  'appointment slots': 'BOOK',
  'book a meeting': 'BOOK',
  'book an appointment': 'BOOK',
  'i need an appointment': 'BOOK',
  'mujhe appointment chahiye': 'BOOK',
  'schedule a meeting': 'BOOK',
  'portfolio:book': 'BOOK',
  'my bookings': 'MY_BOOKINGS',
  'my meetings': 'MY_BOOKINGS',
  inquiry: 'INQUIRY',
  'new inquiry': 'INQUIRY',
  '2': 'SERVICES',
  services: 'SERVICES',
  'our services': 'SERVICES',
  'tell me about your services': 'SERVICES',
  'i want to know about your services': 'SERVICES',
  'portfolio:services': 'SERVICES',
  'what services do you offer': 'SERVICES',
  'what do you do': 'SERVICES',
  '3': 'BUSINESS_INFO',
  info: 'BUSINESS_INFO',
  'business information': 'BUSINESS_INFO',
  'tell me business information': 'BUSINESS_INFO',
  'tell me about your business': 'BUSINESS_INFO',
  'where are you located': 'BUSINESS_INFO',
  'what is your address': 'BUSINESS_INFO',
  'contact details': 'BUSINESS_INFO',
  'what is your phone number': 'BUSINESS_INFO',
  'what is your email address': 'BUSINESS_INFO',
  'phone number kya hai': 'BUSINESS_INFO',
  'aapka address kya hai': 'BUSINESS_INFO',
  'आपका पता क्या है': 'BUSINESS_INFO',
  'portfolio:info': 'BUSINESS_INFO',
  '4': 'TALK_TO_OWNER',
  owner: 'TALK_TO_OWNER',
  'talk to owner': 'TALK_TO_OWNER',
  'talk to the owner': 'TALK_TO_OWNER',
  'mujhe owner se baat karni hai': 'TALK_TO_OWNER',
  'owner se baat karni hai': 'TALK_TO_OWNER',
  'mujhe owner se baat karwa dijiye': 'TALK_TO_OWNER',
  'owner se baat karwa dijiye': 'TALK_TO_OWNER',
  'owner se baat karwa do': 'TALK_TO_OWNER',
  human: 'TALK_TO_OWNER',
  agent: 'TALK_TO_OWNER',
  'portfolio:owner': 'TALK_TO_OWNER',
};

const assistantIdentity =
  /^(?:(?:hi|hello|hey)[, ]+)?(?:who are you|what is your name|what(?:s| s) your name|are you (?:a bot|an ai|human))$/u;

export function isAssistantIdentityQuestion(input: string): boolean {
  return (
    input.length <= 256 && assistantIdentity.test(normalizedQuestion(input))
  );
}

/** Shared narrow greeting recognition; no business intent or menu aliases. */
export function isStandalonePortfolioGreeting(input: string): boolean {
  if (input.length > 256) return false;
  const command = normalizedQuestion(input);
  return (
    /^(?:h[iu]+|he+y+|he+l+o+|namaste|नमस्ते)$/iu.test(command) ||
    assistantIdentity.test(command)
  );
}

const standaloneAvailabilityCommands = new Set([
  'availability',
  'check availability',
  'meeting availability',
  'available times',
  'available slots',
  'available timings',
  'open times',
  'open slots',
  'free slots',
  'when are you free',
  'when are you available',
  'are you free',
  'are you available',
]);

export function classifyPortfolioMenuInput(
  input: unknown,
): PortfolioMenuIntent {
  if (typeof input !== 'string' || input.length > 256) return 'UNKNOWN';
  const key = input.trim().toLowerCase();
  const command = Object.hasOwn(intents, key) ? key : normalizedQuestion(key);
  // High-confidence greeting variants are the only natural-language forms
  // intentionally handled without an AI call. Do not treat arbitrary short
  // customer input as a greeting.
  if (isStandalonePortfolioGreeting(input)) return 'WELCOME';
  if (standaloneAvailabilityCommands.has(command)) return 'BOOK';
  // A refusal to give examples can introduce a separate, explicit owner request.
  if (
    /^(?:no[, ]+(?:i\s+)?(?:do not|don['’]t) have (?:any )?examples[,. ]+)?(?:i\s+(?:just\s+)?(?:want|need)\s+(?:to\s+)?|please\s+)(?:talk|speak)\s+to\s+(?:your|the)\s+owner[.!?]*$/iu.test(
      key.normalize('NFKC'),
    )
  )
    return 'TALK_TO_OWNER';
  return Object.hasOwn(intents, command)
    ? (intents[command] ?? 'UNKNOWN')
    : isNaturalBookingRequest(input)
      ? 'BOOK'
      : isPortfolioContactDetailsRequest(input)
        ? 'BUSINESS_INFO'
        : 'UNKNOWN';
}

function clean(
  value: string | null | undefined,
  maxLength: number,
): string | null {
  // eslint-disable-next-line no-control-regex -- Strip non-printing characters before sending customer text.
  const normalized = value?.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function labelledDetail(label: string, value: string | null): string | null {
  return value === null ? null : `${label}: ${value}`;
}

function cleanMessage(
  value: string | undefined,
  maxLength: number,
): string | null {
  const normalized = value
    ?.replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex -- Preserve newlines but strip other non-printing characters.
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ')
    .trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

export interface PortfolioAssistantContent {
  welcomeText: string;
  fallbackText: string;
  items: readonly BusinessAssistantItem[];
}

function normalizedQuestion(raw: string): string {
  return raw
    .normalize('NFKC')
    .toLocaleLowerCase('en')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * High-precision routing of requests for the business's published contact
 * details. Customer-supplied emails and phone numbers are not such requests.
 * No contact data or tenant-specific phrases are hardcoded here.
 */
export function isPortfolioContactDetailsRequest(input: unknown): boolean {
  if (typeof input !== 'string' || input.length > 256) return false;
  const phrase = normalizedQuestion(input);
  const mentionedContact =
    /\b(?:e ?mail|mail id|phone|mobile|contact (?:number|no|details)|whatsapp number)\b/u.test(
      phrase,
    );
  const asksForContact =
    /^(?:(?:please )?(?:share|send|provide|give|show|tell)(?: me)?|what(?: is| s)?|where(?: is| can i find)?|(?:can|could) you (?:share|send|provide|give|tell)|(?:can|could|may) i have|i need (?:your|the|business|owner)|(?:your )?(?:email|phone|mobile|contact number)(?: id| number| address)?)\b/u.test(
      phrase,
    );
  return (
    mentionedContact &&
    asksForContact &&
    !/\b(?:my email|my phone|my mobile|do not|don t|dont|never)\b/u.test(phrase)
  );
}

/** Explicit menu IDs, numbered custom choices and free-text questions. */
export function findPortfolioAnswer(
  input: unknown,
  assistant?: Pick<PortfolioAssistantContent, 'items'>,
  exactOnly = false,
  menuNumbers = true,
): BusinessAssistantItem | null {
  if (typeof input !== 'string' || input.length > 500 || !assistant)
    return null;
  const enabled = assistant.items.filter((item) => item.enabled);
  const byId = /^portfolio:answer:([a-f0-9-]{36})$/i.exec(input.trim());
  const answerId = byId?.[1]?.toLowerCase();
  if (answerId) {
    return enabled.find((item) => item.id.toLowerCase() === answerId) ?? null;
  }
  if (
    /^portfolio:/i.test(input.trim()) ||
    classifyPortfolioMenuInput(input) !== 'UNKNOWN'
  )
    return null;
  const numberChoice = /^(\d+)[.)]?$/.exec(input.trim());
  if (numberChoice) {
    const selected = Number(numberChoice[1]);
    return menuNumbers && selected >= 5
      ? (enabled.filter((item) => item.showInMenu)[selected - 5] ?? null)
      : null;
  }
  const question = normalizedQuestion(input);
  // Retain API compatibility with callers that previously requested
  // exact-only matching. All free-text direct FAQ delivery now requires an
  // exact match: substring matches can silently drop other customer intents.
  void exactOnly;
  if (question.length < 3) return null;
  let winner: BusinessAssistantItem | null = null;
  let bestScore = 0;
  let ambiguous = false;
  for (const item of enabled) {
    for (const raw of [item.question, ...item.keywords]) {
      const trigger = normalizedQuestion(raw);
      const exact = question === trigger;
      // Paraphrases, multi-clause enquiries and overlapping FAQ triggers
      // belong to the verified AI multi-intent route, not a keyword shortcut.
      const score = exact ? 10000 + trigger.length : 0;
      if (score > bestScore) {
        winner = item;
        bestScore = score;
        ambiguous = false;
      } else if (score > 0 && score === bestScore && winner?.id !== item.id) {
        ambiguous = true;
      }
    }
  }
  return ambiguous ? null : winner;
}

/** Call only for a verified inbound text or verified interactive reply ID. */
export function buildPortfolioMenuReply(
  input: unknown,
  profile: PortfolioMenuProfile,
  meetingTypes: readonly PortfolioMenuMeetingType[],
  assistant?: PortfolioAssistantContent,
  exactFaqOnly = false,
  menuNumbers = true,
): PortfolioMenuReply {
  const intent =
    !menuNumbers && typeof input === 'string' && /^\d+[.)]?$/.test(input.trim())
      ? 'UNKNOWN'
      : classifyPortfolioMenuInput(input);
  const name = clean(profile.name, 100) ?? 'Our Business';
  const coreChoices = CHOICES.map(({ id, title }) => ({ id, title }));
  const customChoices = (assistant?.items ?? [])
    .filter((item) => item.enabled && item.showInMenu)
    .slice(0, 8)
    .map((item) => ({
      id: 'portfolio:answer:' + item.id,
      title: clean(item.question, 60) ?? 'Question',
    }));
  const choices = [...coreChoices, ...customChoices];
  const answer = findPortfolioAnswer(
    input,
    assistant,
    exactFaqOnly,
    menuNumbers,
  );
  if (answer) {
    return {
      intent: 'CUSTOM',
      evidence: { question: answer.question, answer: answer.answer },
      handoff: false,
      choices: [{ id: 'portfolio:menu', title: 'Main Menu' }],
      text:
        cleanMessage(answer.answer, 1500) ??
        defaultBusinessAssistantText.fallbackText,
    };
  }
  if (intent === 'INQUIRY') {
    return { intent, handoff: false, choices, text: inquiryStartPrompt };
  }
  if (intent === 'TALK_TO_OWNER') {
    return {
      intent,
      handoff: true,
      choices: [],
      text: 'Your message is in the business inbox. ' + ownerReplyExpectation,
    };
  }
  const isOnlineBookable =
    profile.bookableTimings ??
    (profile.bookingMode !== 'REQUEST_ONLY' &&
      meetingTypes.some((type) => type.active));
  if (intent === 'BOOK' && !isOnlineBookable) {
    return {
      intent,
      handoff: false,
      choices: [{ id: 'portfolio:owner', title: 'Talk to Owner' }],
      // The customer can actually submit a meeting request through the
      // existing persisted inquiry flow while knowing the business will connect.
      text: `Online booking timings are not configured yet, so ${name} will connect with you shortly.\n\n${inquiryStartPrompt}`,
    };
  }
  if (intent === 'BOOK') {
    const active = meetingTypes.filter((type) => type.active);
    return {
      intent,
      handoff: false,
      choices: [{ id: 'portfolio:menu', title: 'Main Menu' }],
      text: active.length
        ? `Available meeting types at ${name}:\n${active
            .slice(0, 20)
            .map(
              (type, index) =>
                `${String(index + 1)}. ${clean(type.name, 80) ?? 'Meeting'} (${String(type.durationMinutes)} min)`,
            )
            .join('\n')}\n\nChoose a meeting type to continue booking.`
        : 'Online booking is not configured yet. Choose Talk to Owner for help.',
    };
  }
  if (intent === 'SERVICES') {
    const active = meetingTypes.filter((type) => type.active);
    const about = clean(profile.description, 500);
    const options = active.length
      ? 'Available consultation or meeting options:\n' +
        active
          .slice(0, 20)
          .map(
            (type) =>
              '• ' +
              (clean(type.name, 80) ?? 'Meeting') +
              ' — ' +
              String(type.durationMinutes) +
              ' minutes',
          )
          .join('\n')
      : null;
    const details = [about, options].filter(Boolean);
    return {
      intent,
      handoff: false,
      choices,
      text:
        name +
        '\n' +
        (details.length
          ? details.join('\n\n')
          : (cleanMessage(assistant?.fallbackText, 500) ??
            defaultBusinessAssistantText.fallbackText)) +
        '\n\nYou can also type a question in your own words.',
    };
  }
  if (intent === 'BUSINESS_INFO') {
    if (isPortfolioContactDetailsRequest(input)) {
      const requested = normalizedQuestion(String(input));
      const wantsAllContact = /\bcontact details\b/u.test(requested);
      const wantsEmail =
        wantsAllContact || /\b(?:email|e mail|mail id)\b/u.test(requested);
      const wantsPhone =
        wantsAllContact ||
        /\b(?:phone|mobile|contact|whatsapp)\b/u.test(requested);
      // Owner-approved FAQ contact answers are valid published evidence too;
      // never invent details if neither profile nor published FAQ has them.
      const ownerContactAnswer = (kind: 'email' | 'phone'): string | null => {
        const pattern =
          kind === 'email'
            ? /\b(?:email|e mail|mail id)\b/u
            : /\b(?:phone|mobile|contact number|whatsapp number)\b/u;
        const item = assistant?.items.find(
          (candidate) =>
            candidate.enabled &&
            pattern.test(
              normalizedQuestion(
                [candidate.question, ...candidate.keywords].join(' '),
              ),
            ),
        );
        if (!item) return null;
        const hasContactValue =
          kind === 'email'
            ? /[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu.test(item.answer)
            : /\+?\p{Nd}(?:[\p{Zs}().-]*\p{Nd}){6,}/u.test(item.answer);
        return hasContactValue ? cleanMessage(item.answer, 1500) : null;
      };
      const contactDetails = [
        ...(wantsEmail
          ? [
              labelledDetail('Email', clean(profile.email, 254)) ??
                ownerContactAnswer('email') ??
                'Business email: not published in contact settings or published FAQs',
            ]
          : []),
        ...(wantsPhone
          ? [
              labelledDetail('Phone', clean(profile.phone, 30)) ??
                ownerContactAnswer('phone') ??
                'Business phone: not published in contact settings or published FAQs',
            ]
          : []),
      ];
      return {
        intent,
        handoff: false,
        choices: [
          { id: 'portfolio:menu', title: 'Main Menu' },
          { id: 'portfolio:owner', title: 'Talk to Owner' },
        ],
        text: `${name}\n${contactDetails.join('\n')}\nYou can continue in this WhatsApp chat. Reply INQUIRY to send a request or OWNER for a personal reply.`,
      };
    }
    const fields = [
      labelledDetail('Owner', clean(profile.ownerName, 120)),
      clean(profile.description, 500),
      labelledDetail('Address', clean(profile.address, 300)),
      labelledDetail('Website', clean(profile.website, 500)),
      labelledDetail('Phone', clean(profile.phone, 30)),
      labelledDetail('Email', clean(profile.email, 254)),
    ].filter(Boolean);
    return {
      intent,
      handoff: false,
      choices,
      text: `${name}\n${fields.length ? fields.join('\n') : 'Contact the owner for more information.'}`,
    };
  }
  const optionsText = choices
    .map((choice) => {
      const builtIn = CHOICES.findIndex((item) => item.id === choice.id);
      const number =
        builtIn >= 0
          ? builtIn + 1
          : customChoices.findIndex((item) => item.id === choice.id) + 5;
      return String(number) + '. ' + choice.title;
    })
    .join('\n');
  const footer = optionsText
    ? '\n' +
      optionsText +
      '\n\nReply MY BOOKINGS to manage a meeting or INQUIRY to contact the business. You can also type a question.'
    : '\nType your question in your own words.';
  return {
    intent,
    handoff: false,
    choices,
    text:
      intent === 'UNKNOWN'
        ? (cleanMessage(assistant?.fallbackText, 500) ??
            defaultBusinessAssistantText.fallbackText) +
          '\nReply MENU to see the options.'
        : assistantGreeting(name) +
          '\n\nWelcome to ' +
          name +
          '!\n' +
          (cleanMessage(assistant?.welcomeText, 500) ??
            defaultBusinessAssistantText.welcomeText) +
          footer,
  };
}

export function routePortfolioInput(
  input: string,
  profile: PortfolioMenuProfile,
  meetingTypes: readonly PortfolioMenuMeetingType[],
  assistant: PortfolioAssistantContent,
  options: {
    inMenu: boolean;
    aiEnabled: boolean;
    exactFaqOnly?: boolean;
    preference: BookingPreference | 'AMBIGUOUS' | null;
  },
) {
  const naturalBooking = options.inMenu && isNaturalBookingRequest(input);
  const menu = buildPortfolioMenuReply(
    naturalBooking ? 'portfolio:book' : input,
    profile,
    meetingTypes,
    assistant,
    options.aiEnabled || options.exactFaqOnly,
    options.inMenu,
  );
  return {
    ...menu,
    naturalBooking,
    useMenuAi:
      options.inMenu &&
      options.aiEnabled &&
      menu.intent === 'UNKNOWN' &&
      isPortfolioAiQuestion(input),
  };
}

export const noUpcomingPortfolioMeetingsReply =
  'You have no upcoming meetings here. Reply MENU for other options.';

export function portfolioAiFallback(
  assistant: PortfolioAssistantContent,
): string {
  return assistant.fallbackText + '\n\n' + ownerReplyExpectation;
}
