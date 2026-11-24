import {
  defaultBusinessAssistantText,
  type BusinessAssistantItem,
} from '@clinic/contracts';

/**
 * Every queued direct BOT message must still match the same owner-approved
 * revision and active conversation when a worker starts delivery.
 * Missing legacy stamps fail closed. AI replies use their separate signed
 * source/freshness verification path.
 */
export function isPortfolioDirectReplyRevisionCurrent(
  queued: {
    configUpdatedAt: unknown;
    businessName: unknown;
    conversationRevision: unknown;
  },
  current: {
    configUpdatedAt: string | null;
    businessName: string;
    conversationRevision: number;
    mode: 'BOT' | 'HUMAN';
    validOwnerHandoff: boolean;
  },
): boolean {
  return (
    queued.configUpdatedAt === current.configUpdatedAt &&
    queued.businessName === current.businessName &&
    queued.conversationRevision === current.conversationRevision &&
    (current.mode === 'BOT' || current.validOwnerHandoff)
  );
}

interface DirectReplyContext {
  verifiedGreeting: boolean;
  verifiedOwnerHandoff?: boolean;
  handoffReason?: string | null;
  text: string;
  publishedAnswers: readonly Pick<
    BusinessAssistantItem,
    'answer' | 'enabled'
  >[];
  ownerFallbackText: string | null | undefined;
  introductionText?: string;
  welcomeText?: string;
  ownerWelcomeText?: string | undefined;
}

/**
 * An unmarked BOT message may only contain a greeting, a tenant-published
 * exact answer, or this tenant's explicitly authored fallback. Every other
 * portfolio reply must pass the verified AI worker before Meta delivery.
 */
export function canSendDirectPortfolioBotText({
  verifiedGreeting,
  verifiedOwnerHandoff = false,
  handoffReason,
  text,
  publishedAnswers,
  ownerFallbackText,
  introductionText,
  welcomeText,
  ownerWelcomeText,
}: DirectReplyContext): boolean {
  // Greeting authorization is an exact content capability, never a blanket
  // exception for arbitrary text tagged as greeting (including MENU drafts).
  if (verifiedGreeting && welcomeText && text === welcomeText) return true;
  if (verifiedGreeting && introductionText && text === introductionText)
    return true;
  if (verifiedGreeting && ownerWelcomeText && text === ownerWelcomeText)
    return true;
  if (publishedAnswers.some((item) => item.enabled && item.answer === text))
    return true;
  // A handoff may acknowledge the customer only with text expressly
  // written by this owner. A shipped default is never auto-authorized.
  const configuredFallback = ownerFallbackText?.trim();
  const acknowledgement =
    configuredFallback &&
    configuredFallback !== defaultBusinessAssistantText.fallbackText
      ? configuredFallback
      : null;
  if (
    verifiedOwnerHandoff &&
    [
      'OWNER_REQUESTED',
      'AI_FALLBACK',
      'BOOKING_CHANGE_HELP',
      'INQUIRY_SUBMITTED',
    ].includes(handoffReason ?? '') &&
    acknowledgement !== null &&
    text.trim() === acknowledgement
  )
    return true;
  // Compare the normalized owner value with the normalized shipped example.
  // Legacy whitespace around the example must not become owner approval.
  return acknowledgement !== null && text.trim() === acknowledgement;
}
