import {
  defaultBusinessAssistantText,
  type BusinessAssistantItem,
} from '@clinic/contracts';
import { classifyPortfolioMenuInput } from '../../portfolio/portfolio-whatsapp-menu.js';

interface DirectReplyContext {
  latestInboundText: string | null | undefined;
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
}

/**
 * An unmarked BOT message may only contain a greeting, a tenant-published
 * exact answer, or this tenant's explicitly authored fallback. Every other
 * portfolio reply must pass the verified AI worker before Meta delivery.
 */
export function canSendDirectPortfolioBotText({
  latestInboundText,
  verifiedGreeting,
  verifiedOwnerHandoff = false,
  handoffReason,
  text,
  publishedAnswers,
  ownerFallbackText,
  introductionText,
  welcomeText,
}: DirectReplyContext): boolean {
  if (verifiedGreeting && welcomeText && text === welcomeText) return true;
  if (verifiedGreeting && introductionText && text === introductionText)
    return true;
  if (
    verifiedGreeting &&
    latestInboundText &&
    classifyPortfolioMenuInput(latestInboundText) === 'WELCOME'
  )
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
  return Boolean(
    ownerFallbackText &&
    ownerFallbackText !== defaultBusinessAssistantText.fallbackText &&
    ownerFallbackText.trim() === text.trim(),
  );
}
