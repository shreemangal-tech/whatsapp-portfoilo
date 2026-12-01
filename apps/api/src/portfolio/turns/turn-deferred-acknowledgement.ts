import { containsInternalReplyReference } from './reply-text-sanitizer.js';
import type { Prisma } from '@clinic/database';
import { z } from 'zod';
import { customerServiceWindowClosed } from '@clinic/whatsapp';
import type { TurnScope } from './turn-scope.js';

// An operational acknowledgement, not a business claim or fulfillment.
export const defaultDeferredAcknowledgement =
  "I'm checking on that for you. Thank you for your patience.";

export const deferredAcknowledgementSchema = z.strictObject({
  provenance: z.literal('PORTFOLIO_DEFERRED_ACKNOWLEDGEMENT'),
  turnId: z.uuid(),
  messageId: z.uuid(),
  text: z.string().min(1).max(4096),
  automationRevision: z.number().int(),
  memoryEpoch: z.number().int(),
  configurationRevision: z.string(),
});

export async function deferredAcknowledgementPolicy(
  tx: Prisma.TransactionClient,
  scope: TurnScope,
) {
  const lane = await tx.conversation.findFirst({
    where: {
      clinicId: scope.clinicId,
      id: scope.conversationId,
      patientId: scope.contactId,
      mode: 'BOT',
      patient: { deletedAt: null },
      clinic: {
        status: 'ACTIVE',
        deletedAt: null,
        portfolioActivatedAt: { not: null },
      },
    },
    select: {
      automationRevision: true,
      lastInboundAt: true,
      patient: { select: { memoryEpoch: true } },
    },
  });
  if (
    !lane?.lastInboundAt ||
    customerServiceWindowClosed(lane.lastInboundAt, new Date())
  )
    return null;
  const runtime = await tx.portfolioAutomationRuntime.findUnique({
    where: { clinicId: scope.clinicId },
  });
  const config = await tx.portfolioAssistant.findUnique({
    where: { clinicId: scope.clinicId },
    select: {
      aiEnabled: true,
      recoveryVersion: true,
      recoveryText: true,
      recoveryApprovedAt: true,
      updatedAt: true,
    },
  });
  // Terminal operational acknowledgements are distinct from optional custom
  // recovery messages. AI disable, pause, handoff and service window remain gates.
  if (
    runtime?.engineVersion !== 2 ||
    runtime.phase !== 'ACTIVE' ||
    !config?.aiEnabled
  )
    return null;
  const approved =
    config.recoveryVersion > 0 &&
    config.recoveryApprovedAt &&
    config.recoveryText?.trim();
  const text =
    typeof approved === 'string' &&
    approved.length > 0 &&
    approved.length <= 4096 &&
    !containsInternalReplyReference(approved)
      ? approved
      : defaultDeferredAcknowledgement;
  return {
    text,
    automationRevision: lane.automationRevision,
    memoryEpoch: lane.patient.memoryEpoch,
    configurationRevision: config.updatedAt.toISOString(),
  };
}
