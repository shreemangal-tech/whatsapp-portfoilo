/**
 * Phase 4 deterministic business WhatsApp menu.
 * Pure message-to-intent adapter: no AI, database writes or second webhook.
 * The existing signed Meta webhook worker must call this only after tenant resolution.
 */
export type PortfolioMenuIntent =
  | 'WELCOME'
  | 'BOOK'
  | 'SERVICES'
  | 'BUSINESS_INFO'
  | 'TALK_TO_OWNER'
  | 'UNKNOWN';

export type PortfolioMenuProfile = {
  name: string;
  description?: string | null;
  website?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  ownerName?: string | null;
  bookingMode?: 'INSTANT' | 'OWNER_APPROVAL' | 'REQUEST_ONLY';
};
export type PortfolioMenuMeetingType = {
  id: string;
  name: string;
  durationMinutes: number;
  active: boolean;
};
export type PortfolioMenuReply = {
  intent: PortfolioMenuIntent;
  text: string;
  choices: readonly { id: string; title: string }[];
  handoff: boolean;
};

const CHOICES = [
  { id: 'portfolio:book', title: 'Book Appointment' },
  { id: 'portfolio:services', title: 'Our Services' },
  { id: 'portfolio:info', title: 'Business Information' },
  { id: 'portfolio:owner', title: 'Talk to Owner' },
] as const;

const intents: Readonly<Record<string, PortfolioMenuIntent>> = {
  hi: 'WELCOME', hello: 'WELCOME', hey: 'WELCOME', menu: 'WELCOME',
  start: 'WELCOME', 'portfolio:menu': 'WELCOME', '0': 'WELCOME',
  '1': 'BOOK', book: 'BOOK', appointment: 'BOOK',
  'portfolio:book': 'BOOK',
  '2': 'SERVICES', services: 'SERVICES', 'portfolio:services': 'SERVICES',
  '3': 'BUSINESS_INFO', info: 'BUSINESS_INFO',
  'portfolio:info': 'BUSINESS_INFO',
  '4': 'TALK_TO_OWNER', owner: 'TALK_TO_OWNER',
  human: 'TALK_TO_OWNER', agent: 'TALK_TO_OWNER',
  'portfolio:owner': 'TALK_TO_OWNER',
};

export function classifyPortfolioMenuInput(input: unknown): PortfolioMenuIntent {
  if (typeof input !== 'string' || input.length > 256) return 'UNKNOWN';
  return intents[input.trim().toLowerCase()] ?? 'UNKNOWN';
}

function clean(value: string | null | undefined, maxLength: number): string | null {
  const normalized = value?.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

/** Call only for a verified inbound text or verified interactive reply ID. */
export function buildPortfolioMenuReply(
  input: unknown,
  profile: PortfolioMenuProfile,
  meetingTypes: readonly PortfolioMenuMeetingType[],
): PortfolioMenuReply {
  const intent = classifyPortfolioMenuInput(input);
  const name = clean(profile.name, 100) ?? 'Our Business';
  const choices = CHOICES.filter((choice) =>
    profile.bookingMode !== 'REQUEST_ONLY' || choice.id !== 'portfolio:book'
  ).map(({ id, title }) => ({ id, title }));
  if (intent === 'TALK_TO_OWNER') {
    return {
      intent, handoff: true, choices: [],
      text: 'Thank you. Your message will be shared with the business owner.',
    };
  }
  if (intent === 'BOOK' && profile.bookingMode === 'REQUEST_ONLY') {
    return {
      intent,
      handoff: false,
      choices: [{ id: 'portfolio:owner', title: 'Talk to Owner' }],
      text: 'This business accepts inquiries only. Please choose Talk to Owner to request a time.',
    };
  }
  if (intent === 'BOOK') {
    const active = meetingTypes.filter((type) => type.active);
    return {
      intent, handoff: false, choices: [{ id: 'portfolio:menu', title: 'Main Menu' }],
      text: active.length
        ? `Available meeting types at ${name}:\n${active.slice(0, 20).map((type, index) =>
          `${index + 1}. ${clean(type.name, 80) ?? 'Meeting'} (${type.durationMinutes} min)`
        ).join('\n')}\n\nChoose a meeting type to continue booking.`
        : 'Online booking is not configured yet. Choose Talk to Owner for help.',
    };
  }
  if (intent === 'SERVICES') {
    const active = meetingTypes.filter((type) => type.active);
    return {
      intent, handoff: false, choices,
      text: active.length
        ? `Services at ${name}:\n${active.slice(0, 20).map((type) =>
          `• ${clean(type.name, 80) ?? 'Meeting'} — ${type.durationMinutes} minutes`
        ).join('\n')}`
        : `${name} has not published its services yet.`,
    };
  }
  if (intent === 'BUSINESS_INFO') {
    const fields = [
      profile.ownerName ? `Owner: ${clean(profile.ownerName, 120)}` : null,
      clean(profile.description, 500),
      profile.address ? `Address: ${clean(profile.address, 300)}` : null,
      profile.website ? `Website: ${clean(profile.website, 500)}` : null,
      profile.phone ? `Phone: ${clean(profile.phone, 30)}` : null,
      profile.email ? `Email: ${clean(profile.email, 254)}` : null,
    ].filter(Boolean);
    return {
      intent, handoff: false, choices,
      text: `${name}\n${fields.length ? fields.join('\n') : 'Contact the owner for more information.'}`,
    };
  }
  const optionsText = choices.map((choice) =>
    `${CHOICES.findIndex((item) => item.id === choice.id) + 1}. ${choice.title}`
  ).join('\n');
  return {
    intent, handoff: false, choices,
    text: intent === 'UNKNOWN'
      ? `Sorry, I did not recognize that option. Welcome to ${name}. Please choose an option:\n${optionsText}`
      : `Welcome to ${name}! How can we help you?\n${optionsText}`,
  };
}
