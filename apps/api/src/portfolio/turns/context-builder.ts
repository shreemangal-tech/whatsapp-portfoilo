import { ObjectiveHistorySearch } from '../objectives/objective-history-search.js';
import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@clinic/database';

import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import { redactConversationContacts } from '../portfolio-context-privacy.js';
import {
  publicBusinessSelect,
  publicBusinessView,
} from '../portfolio-whatsapp-menu.js';
import { businessAssistantItemSchema } from '@clinic/contracts';
import { z } from 'zod';
import { assertCurrentLease, type TurnLease } from './durable-turn-store.js';
import { buildTurnSpans } from './turn-foundation.js';
import { lockTurnLane, type TurnScope } from './turn-scope.js';

function hash(value: unknown): string {
  const serialized: unknown = JSON.stringify(value);
  if (typeof serialized !== 'string')
    throw new Error('CONTEXT_REVISION_INVALID');
  return createHash('sha256').update(serialized).digest('hex');
}

/**
 * Internal scoped read snapshot; not a model-ready prompt. It intentionally
 * stops on a deletion tombstone until all legacy/history readers and the
 * re-disclosure policy have been migrated. No calls or sends under locks.
 */
export class ContextBuilder {
  constructor(private readonly db: PrismaClient) {}

  async build(raw: TurnScope, lease: TurnLease) {
    return withTenantTransaction(this.db, raw.clinicId, (tx) =>
      this.buildInTransaction(tx, raw, lease),
    );
  }

  /** Internal only: allows final revision comparison in the commit transaction. */
  async buildInTransaction(
    tx: Prisma.TransactionClient,
    raw: TurnScope,
    lease: TurnLease,
  ) {
    await lockTurnLane(tx, raw);
    await assertCurrentLease(tx, raw, lease);
    return this.readSnapshot(tx, raw, lease.turnId, lease.fence);
  }

  /** Read-only dispatch snapshot; committed state never grants send permission itself. */
  async buildCommittedInTransaction(
    tx: Prisma.TransactionClient,
    raw: TurnScope,
    turnId: string,
  ) {
    await lockTurnLane(tx, raw);
    const turn = await tx.conversationTurn.findFirstOrThrow({
      where: { ...raw, id: turnId, status: 'COMMITTED' },
      select: { leaseFence: true },
    });
    return this.readSnapshot(tx, raw, turnId, turn.leaseFence);
  }

  private async readSnapshot(
    tx: Prisma.TransactionClient,
    raw: TurnScope,
    turnId: string,
    fence: bigint,
  ) {
    const { scope, lane } = await lockTurnLane(tx, raw);
    const runtimePin = await tx.portfolioAutomationRuntime.findUnique({
      where: { clinicId: scope.clinicId },
      select: { engineVersion: true, phase: true, revision: true },
    });
    const tombstone = await tx.customerMemoryTombstone.findFirst({
      where: { clinicId: scope.clinicId, contactId: scope.contactId },
      select: { id: true },
    });
    if (tombstone) {
      return {
        status: 'BLOCKED' as const,
        reason: 'MEMORY_REDACTION_REQUIRED',
      };
    }
    const business = await tx.clinic.findFirstOrThrow({
      where: { id: scope.clinicId, deletedAt: null },
      select: {
        ...publicBusinessSelect,
        portfolioProfile: {
          select: {
            ...publicBusinessSelect.portfolioProfile.select,
            category: true,
          },
        },
        portfolioAssistant: {
          select: {
            itemsJson: true,
            businessInstructions: true,
            updatedAt: true,
            aiEnabled: true,
            recoveryVersion: true,
            recoveryEnabled: true,
            recoveryText: true,
            recoveryApprovedAt: true,
          },
        },
      },
    });
    const configuration = business.portfolioAssistant;
    const booking = publicBusinessView(business);
    if (!configuration?.aiEnabled) {
      return { status: 'BLOCKED' as const, reason: 'ASSISTANT_DISABLED' };
    }
    const published = z
      .array(businessAssistantItemSchema)
      .safeParse(configuration.itemsJson);
    if (!published.success) {
      return {
        status: 'BLOCKED' as const,
        reason: 'INVALID_PUBLISHED_KNOWLEDGE',
      };
    }
    const turn = await tx.conversationTurn.findFirstOrThrow({
      where: { ...scope, id: turnId },
      select: {
        inputs: {
          orderBy: { position: 'asc' },
          select: {
            message: {
              select: {
                id: true,
                textBody: true,
                messageType: true,
                createdAt: true,
              },
            },
          },
        },
      },
    });
    if (
      !turn.inputs.length ||
      turn.inputs.some(
        ({ message }) =>
          message.messageType !== 'TEXT' || message.textBody === null,
      )
    ) {
      return {
        status: 'BLOCKED' as const,
        reason: 'INPUT_REQUIRES_OWNER_OR_MEDIA_HANDLER',
      };
    }
    const inbound = turn.inputs.map(({ message }) => ({
      id: message.id,
      text: message.textBody ?? '',
    }));
    const spans = buildTurnSpans(inbound);
    const conversation = await tx.conversation.findFirstOrThrow({
      where: {
        clinicId: scope.clinicId,
        id: scope.conversationId,
        patientId: scope.contactId,
      },
      select: { botContextJson: true },
    });
    // Do not use phone-based inquiry guesses: unbackfilled inquiries stay
    // out of context until a verified stable contact link exists.
    const objectives = await tx.portfolioInquiry.findMany({
      where: {
        clinicId: scope.clinicId,
        contactId: scope.contactId,
        status: { in: ['NEW', 'FOLLOW_UP'] },
      },
      select: {
        id: true,
        subject: true,
        status: true,
        revision: true,
        updatedAt: true,
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    });
    const obligationRows = await tx.responseObligation.findMany({
      where: {
        clinicId: scope.clinicId,
        contactId: scope.contactId,
        conversationId: scope.conversationId,
        state: {
          in: [
            'OPEN',
            'PLANNED',
            'DISPATCHED',
            'CAPTURED_FOR_OWNER',
            'DELIVERY_FAILED_NEEDS_RECOVERY',
          ],
        },
      },
      select: {
        id: true,
        sourceTurnId: true,
        sourceSpanId: true,
        inquiryId: true,
        kind: true,
        state: true,
        sourceMessageId: true,
        startUtf16: true,
        endUtf16: true,
        sourceInput: {
          select: {
            message: { select: { textBody: true, messageType: true } },
          },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const obligations = obligationRows.map(({ sourceInput, ...row }) => {
      const text = sourceInput.message.textBody ?? '';
      if (
        row.startUtf16 < 0 ||
        row.endUtf16 > text.length ||
        row.endUtf16 < row.startUtf16
      )
        throw new Error('OBLIGATION_SOURCE_INVALID');
      const excerpt = text.slice(row.startUtf16, row.endUtf16);
      const sourceHash = hash([
        row.sourceMessageId,
        row.startUtf16,
        row.endUtf16,
        excerpt,
      ]);
      if (sourceHash !== row.sourceSpanId)
        throw new Error('OBLIGATION_SOURCE_CHANGED');
      return {
        ...row,
        excerpt: redactConversationContacts(excerpt),
        messageType: sourceInput.message.messageType,
      };
    });
    const [clock] = await tx.$queryRaw<
      { now: Date }[]
    >`SELECT clock_timestamp() AS now`;
    if (!clock) throw new Error('CONTEXT_CLOCK_UNAVAILABLE');
    const now = clock.now;
    const memory = await tx.customerMemoryFact.findMany({
      where: {
        clinicId: scope.clinicId,
        contactId: scope.contactId,
        memoryEpoch: lane.patient.memoryEpoch,
        status: { in: ['ACTIVE', 'CONFLICT'] },
        OR: [{ validUntil: null }, { validUntil: { gt: now } }],
      },
      select: {
        id: true,
        inquiryId: true,
        field: true,
        value: true,
        provenance: true,
        sourceSpans: true,
        revision: true,
        status: true,
      },
      orderBy: [{ field: 'asc' }, { id: 'asc' }],
    });
    const conflictKeys = new Set(
      memory
        .filter((fact) => fact.status === 'CONFLICT')
        .map((fact) => JSON.stringify([fact.inquiryId, fact.field])),
    );
    const customerFacts = memory.filter(
      (fact) =>
        fact.status === 'ACTIVE' &&
        !conflictKeys.has(JSON.stringify([fact.inquiryId, fact.field])),
    );
    const prior = await tx.conversationTurn.findMany({
      where: {
        ...scope,
        id: { not: turnId },
        status: { in: ['COMMITTED', 'COMPLETED', 'DEFERRED'] },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 6,
      select: {
        inputs: {
          select: { message: { select: { createdAt: true } } },
          orderBy: { position: 'asc' },
          take: 1,
        },
      },
    });
    const firstCurrent = turn.inputs[0]?.message.createdAt;
    if (!firstCurrent) throw new Error('TURN_INPUT_NOT_AVAILABLE');
    const earliest = prior
      .flatMap(({ inputs }) => inputs.map(({ message }) => message.createdAt))
      .reduce((oldest, date) => (date < oldest ? date : oldest), firstCurrent);
    const recent = await tx.message.findMany({
      where: {
        clinicId: scope.clinicId,
        conversationId: scope.conversationId,
        id: { notIn: inbound.map(({ id }) => id) },
        createdAt: {
          ...(prior.length ? { gte: earliest } : {}),
          lt: firstCurrent,
        },
        messageType: 'TEXT',
        OR: [
          { direction: 'INBOUND' },
          { direction: 'OUTBOUND', status: { in: ['DELIVERED', 'READ'] } },
        ],
      },
      select: {
        id: true,
        direction: true,
        senderType: true,
        status: true,
        textBody: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 16,
    });
    const publishedFacts = published.data
      .filter((item) => item.enabled)
      .map(({ id, question, answer }) => ({ id, question, answer }));
    const businessIdentity = {
      name: business.name,
      profile: business.portfolioProfile,
      timezone: business.timezone,
      publishedPhone: business.phone,
      publishedEmail: business.email,
    };
    const pendingAdmissions = await tx.portfolioTurnAdmission.findMany({
      where: {
        clinicId: scope.clinicId,
        conversationId: scope.conversationId,
        contactId: scope.contactId,
        engineVersion: 2,
        state: 'PENDING',
      },
      select: { messageId: true, createdAt: true },
      orderBy: [{ createdAt: 'asc' }, { messageId: 'asc' }],
    });
    const historicalEvidence = await new ObjectiveHistorySearch(
      this.db,
    ).searchInTransaction(
      tx,
      scope,
      turnId,
      inbound.map((item) => redactConversationContacts(item.text)).join('\n'),
    );
    const approvedRecovery =
      configuration.recoveryEnabled &&
      configuration.recoveryVersion > 0 &&
      configuration.recoveryText &&
      configuration.recoveryApprovedAt
        ? {
            version: configuration.recoveryVersion,
            text: configuration.recoveryText,
            approvedAt: configuration.recoveryApprovedAt.toISOString(),
          }
        : null;
    const revisions = {
      automationRevision: lane.automationRevision,
      memoryEpoch: lane.patient.memoryEpoch,
      memoryRevision: lane.patient.memoryRevision,
      knowledgeHash: hash([
        businessIdentity,
        publishedFacts,
        business.portfolioCalendar,
      ]),
      configRevision: configuration.updatedAt.toISOString(),
      workflowRevision: hash(conversation.botContextJson),
      entityRevisions: Object.fromEntries<string>([
        ...objectives.map(({ id, revision, updatedAt }): [string, string] => [
          `objective:${id}`,
          `${String(revision)}:${updatedAt.toISOString()}`,
        ]),
        ['obligations', hash(obligationRows)],
        ['memory', hash(memory)],
        ['inbound', hash(spans)],
        ['dialogue', hash(recent)],
        ['runtime', hash(runtimePin)],
        ['history', hash(historicalEvidence)],
        ['pendingAdmissions', hash(pendingAdmissions)],
        [
          'approvedRecovery',
          hash({
            version: configuration.recoveryVersion,
            enabled: configuration.recoveryEnabled,
            text: configuration.recoveryText ?? null,
          }),
        ],
      ]),
      leaseFence: fence.toString(),
    };
    return {
      status: 'READY' as const,
      turnId: turnId,
      observedAt: now,
      runtimePin,
      revisions,
      businessIdentity,
      // Published configuration describes capabilities, never live availability
      // or a committed appointment. Tools must still read and authorize those.
      bookingConfiguration: {
        policy: booking.policy,
        meetingTypes: booking.meetingTypes,
        timezone: booking.timezone,
      },
      publishedFacts,
      behavioralRules: configuration.businessInstructions,
      // Server-only operational authority; not included in the model prompt.
      approvedRecovery,
      historicalEvidence,
      customerFacts,
      // Preserve competing evidence without presenting either as settled truth.
      memoryConflicts: memory.filter((fact) =>
        conflictKeys.has(JSON.stringify([fact.inquiryId, fact.field])),
      ),
      objectives,
      obligations,
      workflow: conversation.botContextJson,
      recentDialogue: recent.reverse().map(({ textBody, ...message }) => ({
        ...message,
        text: redactConversationContacts(textBody ?? ''),
      })),
      // Raw spans are server evidence, not directly serialized into a prompt.
      inbound: spans,
      // Full-message redaction prevents a contact identifier split across
      // span boundaries from leaking. This block is not an external prompt.
      redactedInbound: inbound.map(({ id, text }) => ({
        id,
        text: redactConversationContacts(text),
      })),
      warnings: conflictKeys.size
        ? ['MEMORY_CONFLICT_REQUIRES_CLARIFICATION']
        : [],
      // Quotes, live reads, semantic retrieval, token budgets and model-safe
      // rendering of all remaining blocks must be completed before cutover.
    };
  }
}
