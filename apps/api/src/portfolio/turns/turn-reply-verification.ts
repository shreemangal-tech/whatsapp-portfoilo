import {
  assistantWelcome,
  portfolioAssistantIdentity,
} from '../portfolio-contact-introduction.js';
import { isStandalonePortfolioGreeting } from '../portfolio-whatsapp-menu.js';
import type { ReadyTurnContext } from './turn-model-context.js';

export interface ReplyUnit {
  id: string;
  spanIds: string[];
  evidenceIds: string[];
  text: string;
}

/** Only an existing server-rendered greeting can avoid semantic verification.
 * Free-form model output, including text labeled COURTESY, never qualifies.
 */
export function deterministicGreeting(
  context: ReadyTurnContext,
): ReplyUnit | null {
  const span = context.inbound[0];
  const workflow = context.workflow;
  if (
    context.runtimePin?.engineVersion !== 2 ||
    context.runtimePin.phase !== 'ACTIVE' ||
    context.hasCommittedActionResults ||
    context.inbound.length !== 1 ||
    !span ||
    context.redactedInbound.length !== 1 ||
    context.redactedInbound[0]?.text !== span.rawText ||
    context.behavioralRules.trim() ||
    context.warnings.length ||
    context.objectives.length ||
    context.customerMeetings.length ||
    context.customerFacts.length ||
    context.recentDialogue.length ||
    context.offeredSlots.length ||
    context.obligations.some(
      (item) =>
        item.sourceTurnId !== context.turnId || item.state !== 'PLANNED',
    ) ||
    (workflow !== null &&
      (typeof workflow !== 'object' ||
        Array.isArray(workflow) ||
        Object.keys(workflow).length > 0)) ||
    !isStandalonePortfolioGreeting(span.rawText)
  )
    return null;
  const name = context.businessIdentity.name;
  if (!name.trim() || /[\p{Cc}\p{Cf}]/u.test(name)) return null;
  const text = assistantWelcome(name);
  if (text.length > 4096) return null;
  return {
    id: 'server-greeting',
    spanIds: [span.id],
    evidenceIds: [portfolioAssistantIdentity.evidenceId, 'business-profile'],
    text,
  };
}

export type ReplyRisk =
  'CONVERSATIONAL' | 'GROUNDED_INFORMATION' | 'TOOL_RESULT';

/** Risk is derived from the validated evidence and actual tool results,
 * never from a risk label chosen by the generator.
 */
export function replyRisk(
  units: readonly ReplyUnit[],
  resultIds: ReadonlySet<string>,
): ReplyRisk {
  const ids = units.flatMap((unit) => unit.evidenceIds);
  if (ids.some((id) => resultIds.has(id))) return 'TOOL_RESULT';
  if (
    ids.length &&
    ids.every((id) => id === portfolioAssistantIdentity.evidenceId)
  )
    return 'CONVERSATIONAL';
  return 'GROUNDED_INFORMATION';
}

/** A valid verifier envelope contains exactly one boolean decision per unit. */
export function exactReplyVerdict(
  units: readonly ReplyUnit[],
  verdict: {
    replyAccepted: boolean;
    units: readonly { id: string; accepted: boolean }[];
  },
): boolean {
  const ids = new Set(units.map((unit) => unit.id));
  return (
    ids.size === units.length &&
    verdict.units.length === units.length &&
    new Set(verdict.units.map((unit) => unit.id)).size === units.length &&
    verdict.units.every((unit) => ids.has(unit.id))
  );
}
