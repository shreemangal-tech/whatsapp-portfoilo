import {
  defaultBusinessAssistantText,
  type BusinessAssistantItem,
} from '@clinic/contracts';
import { classifyPortfolioMenuInput } from '../../portfolio/portfolio-whatsapp-menu.js';

interface DirectReplyContext {
  latestInboundText: string | null | undefined;
  verifiedGreeting: boolean;
  text: string;
  publishedAnswers: readonly Pick<
    BusinessAssistantItem,
    'answer' | 'enabled'
  >[];
  ownerFallbackText: string | null | undefined;
}

/**
 * An unmarked BOT message may only contain a greeting, a tenant-published
 * exact answer, or this tenant's explicitly authored fallback. Every other
 * portfolio reply must pass the verified AI worker before Meta delivery.
 */
export function canSendDirectPortfolioBotText({
  latestInboundText,
  verifiedGreeting,
  text,
  publishedAnswers,
  ownerFallbackText,
}: DirectReplyContext): boolean {
  if (
    verifiedGreeting &&
    latestInboundText &&
    classifyPortfolioMenuInput(latestInboundText) === 'WELCOME'
  )
    return true;
  if (publishedAnswers.some((item) => item.enabled && item.answer === text))
    return true;
  return Boolean(
    ownerFallbackText &&
    ownerFallbackText !== defaultBusinessAssistantText.fallbackText &&
    ownerFallbackText.trim() === text.trim(),
  );
}
