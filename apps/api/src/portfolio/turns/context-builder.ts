import { hasStoredActionResults } from './turn-action-authorization.js';
import {
  isSourceAfterErasure,
  loadSourceArrivals,
  memoryRedactedSource,
} from './source-chronology.js';
import { ObjectiveHistorySearch } from '../objectives/objective-history-search.js';
import { PortfolioMeetingsService } from '../portfolio-meetings.service.js';
import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient, type MessageModel } from '@clinic/database';

import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import { redactConversationContacts } from '../portfolio-context-privacy.js';
import {
  publicBusinessSelect,
  publicBusinessView,
} from '../portfolio-whatsapp-menu.js';
import { businessAssistantItemSchema } from '@clinic/contracts';
import { z } from 'zod';
import {
  calendarOfferSchema,
  offeredSlotRef,
  validateCalendarOffers,
} from './turn-calendar-offers.js';
export { offeredSlotRef } from './turn-calendar-offers.js';
import { assertCurrentLease, type TurnLease } from './durable-turn-store.js';
import { buildTurnSpans } from './turn-foundation.js';
import {
  lockTurnLane,
  type TurnLaneOptions,
  type TurnScope,
} from './turn-scope.js';

function hash(value: unknown): string {
  const serialized: unknown = JSON.stringify(value);
  if (typeof serialized !== 'string')
    throw new Error('CONTEXT_REVISION_INVALID');
  return createHash('sha256').update(serialized).digest('hex');
}

const storedReadResultsSchema = z.object({
  envelopes: z.array(
    z.object({
      messageId: z.uuid(),
      evidenceIds: z.array(z.string()),
      text: z.string(),
      calendarOffers: z.array(calendarOfferSchema).optional(),
    }),
  ),
  readResults: z
    .array(
      z.object({
        evidenceId: z.string(),
        meetingTypeId: z.uuid(),
        meetingTypeName: z.string().optional(),
        timezone: z.string().min(1),
        slots: z.array(z.iso.datetime()),
        observedAt: z.iso.datetime(),
      }),
    )
    .optional(),
});

function formatLocalInstant(instant: Date, timezone: string) {
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);
  return { localDate: date, localTime: time };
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
    options?: TurnLaneOptions,
  ) {
    const locked = await lockTurnLane(tx, raw, options);
    await assertCurrentLease(tx, raw, lease);
    return this.readSnapshot(tx, locked, lease.turnId, lease.fence, options);
  }

  /** Read-only dispatch snapshot; committed state never grants send permission itself. */
  async buildCommittedInTransaction(
    tx: Prisma.TransactionClient,
    raw: TurnScope,
    turnId: string,
    options?: TurnLaneOptions,
  ) {
    const locked = await lockTurnLane(tx, raw, options);
    const turn = await tx.conversationTurn.findFirstOrThrow({
      where: { ...raw, id: turnId, status: 'COMMITTED' },
      select: { leaseFence: true },
    });
    return this.readSnapshot(tx, locked, turnId, turn.leaseFence, options);
  }

  private async readSnapshot(
    tx: Prisma.TransactionClient,
    locked: Awaited<ReturnType<typeof lockTurnLane>>,
    turnId: string,
    fence: bigint,
    options?: TurnLaneOptions,
  ) {
    // Reuse locks acquired inside this same transaction, never across turns.
    const { scope, lane } = locked;
    const runtimePin = await tx.portfolioAutomationRuntime.findUnique({
      where: { clinicId: scope.clinicId },
      select: { engineVersion: true, phase: true, revision: true },
    });
    const tombstones = await tx.customerMemoryTombstone.findMany({
      where: { clinicId: scope.clinicId, contactId: scope.contactId },
      select: { field: true, sourceWatermark: true },
    });
    if (tombstones.some((row) => row.field === null)) {
      return {
        status: 'BLOCKED' as const,
        reason: 'MEMORY_REDACTION_REQUIRED',
      };
    }
    const latestWatermark = (rows: typeof tombstones) =>
      rows.reduce<Date | null>(
        (latest, row) =>
          !latest || row.sourceWatermark > latest
            ? row.sourceWatermark
            : latest,
        null,
      );
    // Only full-contact erasure invalidates structured calendar evidence.
    // Raw history has no reliable field-level lineage: never expose older
    // free text after any erasure until field-level redaction is available.
    const tombstoneWatermark = latestWatermark(
      tombstones.filter((row) => row.field === null || row.field === '*'),
    );
    const rawSourceWatermark = latestWatermark(tombstones);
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
        segments: true,
        inputs: {
          orderBy: { position: 'asc' },
          select: {
            message: {
              select: {
                id: true,
                providerMessageId: true,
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
      receivedAt: message.createdAt.toISOString(),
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
        createdAt: true,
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
            message: {
              select: {
                id: true,
                providerMessageId: true,
                textBody: true,
                messageType: true,
                createdAt: true,
              },
            },
          },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const [clock] = await tx.$queryRaw<
      { now: Date }[]
    >`SELECT clock_timestamp() AS now`;
    if (!clock) throw new Error('CONTEXT_CLOCK_UNAVAILABLE');
    const now = clock.now;
    const memoryRows = await tx.customerMemoryFact.findMany({
      where: {
        clinicId: scope.clinicId,
        contactId: scope.contactId,
        memoryEpoch: lane.patient.memoryEpoch,
        AND: [
          {
            OR: [
              { inquiryId: null },
              { inquiryId: { in: objectives.map((item) => item.id) } },
            ],
          },
          {
            OR: [
              { validUntil: null },
              { validUntil: { gt: now } },
              { field: 'customerName', inquiryId: null },
            ],
          },
        ],
        status: { in: ['ACTIVE', 'CONFLICT'] },
      },
      select: {
        id: true,
        inquiryId: true,
        field: true,
        value: true,
        provenance: true,
        sourceSpans: true,
        observedAt: true,
        revision: true,
        status: true,
        validUntil: true,
      },
      orderBy: [{ field: 'asc' }, { id: 'asc' }],
    });
    const memory = memoryRows.filter(
      (fact) => !fact.validUntil || fact.validUntil > now,
    );
    const matchesContactName = (fact: (typeof memoryRows)[number]) =>
      fact.field === 'customerName' &&
      fact.inquiryId === null &&
      fact.value !== null &&
      typeof fact.value === 'object' &&
      !Array.isArray(fact.value) &&
      fact.value.text === lane.patient.name;
    // The denormalized contact label must not revive an expired memory fact.
    // Preserve independently maintained contact labels with no matching fact.
    const customerName =
      memoryRows.some(
        (fact) =>
          matchesContactName(fact) && fact.validUntil && fact.validUntil <= now,
      ) && !memory.some(matchesContactName)
        ? null
        : (lane.patient.name ?? null);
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
        status: true,
        frozenReplyPlan: true,
        envelopes: {
          select: {
            message: {
              select: {
                id: true,
                status: true,
                providerMessageId: true,
                outboundSendStartedAt: true,
                outboundSendState: true,
                createdAt: true,
              },
            },
          },
        },
        inputs: {
          select: { message: { select: { createdAt: true } } },
          orderBy: { position: 'asc' },
          take: 1,
        },
      },
    });
    const customerMeetingRows = lane.patient.whatsappE164
      ? await tx.portfolioMeeting.findMany({
          where: {
            clinicId: scope.clinicId,
            customerPhone: lane.patient.whatsappE164,
            startsAt: { gt: now },
            status: { in: ['PENDING', 'CONFIRMED'] },
          },
          select: {
            id: true,
            meetingTypeId: true,
            startsAt: true,
            endsAt: true,
            status: true,
          },
          orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
          take: 20,
        })
      : [];
    const customerMeetings = customerMeetingRows.map((meeting) => {
      const startLocal = formatLocalInstant(meeting.startsAt, booking.timezone);
      const endLocal = formatLocalInstant(meeting.endsAt, booking.timezone);
      return {
        id: meeting.id,
        meetingTypeId: meeting.meetingTypeId,
        startsAt: meeting.startsAt.toISOString(),
        endsAt: meeting.endsAt.toISOString(),
        status: meeting.status,
        timezone: booking.timezone,
        localDate: startLocal.localDate,
        localStart: startLocal.localTime,
        localEnd: endLocal.localTime,
      };
    });
    const firstCurrent = turn.inputs[0]?.message.createdAt;
    if (!firstCurrent) throw new Error('TURN_INPUT_NOT_AVAILABLE');
    const offeredSlotMap = new Map<
      string,
      {
        slotRef: string;
        meetingTypeId: string;
        startsAt: string;
        localDate: string;
        localTime: string;
        timezone: string;
        observedAt: string;
      }
    >();
    const activeMeetingTypes = new Set(
      booking.meetingTypes.map((item) => item.id),
    );
    if (booking.bookable) {
      for (const priorTurn of prior) {
        if (
          priorTurn.status !== 'COMMITTED' &&
          priorTurn.status !== 'COMPLETED'
        )
          continue;
        const parsedPlan = storedReadResultsSchema.safeParse(
          priorTurn.frozenReplyPlan,
        );
        if (!parsedPlan.success || !parsedPlan.data.readResults) continue;
        for (const read of parsedPlan.data.readResults) {
          if (
            !activeMeetingTypes.has(read.meetingTypeId) ||
            read.meetingTypeName !==
              booking.meetingTypes.find(
                (type) => type.id === read.meetingTypeId,
              )?.name
          )
            continue;
          // A staged or uncertain offer is not a prior customer-visible offer.
          // A successful provider send must have begun before the new input,
          // and its exact frozen envelope must cite this availability result.
          const visible = new Set<string>();
          for (const { message } of priorTurn.envelopes) {
            const acknowledged =
              message.providerMessageId !== null &&
              message.outboundSendState === 'ACKNOWLEDGED' &&
              ['SENT', 'DELIVERED', 'READ'].includes(message.status) &&
              message.outboundSendStartedAt !== null &&
              message.outboundSendStartedAt <= firstCurrent &&
              (!tombstoneWatermark || message.createdAt > tombstoneWatermark);
            if (!acknowledged) continue;
            const envelope = parsedPlan.data.envelopes.find(
              (item) => item.messageId === message.id,
            );
            if (
              !envelope ||
              !validateCalendarOffers(
                scope,
                parsedPlan.data.readResults,
                envelope,
              )
            )
              continue;
            for (const offer of envelope.calendarOffers ?? [])
              if (offer.readEvidenceId === read.evidenceId)
                visible.add(offer.startsAt);
          }
          for (const slotIso of visible) {
            const instant = new Date(slotIso);
            if (Number.isNaN(instant.getTime()) || instant <= now) continue;
            const slotRef = offeredSlotRef(
              scope.clinicId,
              scope.conversationId,
              read.meetingTypeId,
              slotIso,
            );
            if (offeredSlotMap.has(slotRef)) continue;
            const local = formatLocalInstant(instant, booking.timezone);
            offeredSlotMap.set(slotRef, {
              slotRef,
              meetingTypeId: read.meetingTypeId,
              startsAt: slotIso,
              localDate: local.localDate,
              localTime: local.localTime,
              timezone: booking.timezone,
              observedAt: read.observedAt,
            });
          }
        }
      }
    }
    // A prior acknowledged offer is not a reservation. Recheck live slots.
    const liveSlotsByDay = new Map<string, Set<string>>();
    const offeredSlots = [...offeredSlotMap.values()];
    for (const offer of offeredSlots) {
      const key = `${offer.meetingTypeId}:${offer.localDate}`;
      if (!liveSlotsByDay.has(key)) {
        liveSlotsByDay.set(
          key,
          new Set(
            await PortfolioMeetingsService.slotsInTransaction(
              tx,
              scope.clinicId,
              { meetingTypeId: offer.meetingTypeId, date: offer.localDate },
              now,
            ),
          ),
        );
      }
    }
    const availableOffers = offeredSlots.filter((offer) =>
      liveSlotsByDay
        .get(`${offer.meetingTypeId}:${offer.localDate}`)
        ?.has(offer.startsAt),
    );
    const earliest = prior
      .flatMap(({ inputs }) => inputs.map(({ message }) => message.createdAt))
      .reduce((oldest, date) => (date < oldest ? date : oldest), firstCurrent);
    const recentSince = prior.length ? earliest : null;
    // Apply privacy before LIMIT so hidden retained rows cannot crowd out
    // eligible recent context. Preserve the same provider-time bounds and roles.
    const recent = await tx.$queryRaw<
      Pick<
        MessageModel,
        | 'id'
        | 'direction'
        | 'senderType'
        | 'status'
        | 'textBody'
        | 'createdAt'
        | 'providerMessageId'
      >[]
    >`
      SELECT m.id, m.direction, m.sender_type AS "senderType", m.status,
        m.text_body AS "textBody", m.created_at AS "createdAt",
        m.provider_message_id AS "providerMessageId"
      FROM messages m
      WHERE m.clinic_id = ${scope.clinicId}::uuid
        AND m.conversation_id = ${scope.conversationId}::uuid
        AND m.id NOT IN (${Prisma.join(inbound.map(({ id }) => Prisma.sql`${id}::uuid`))})
        AND (${recentSince}::timestamptz IS NULL OR m.created_at >= ${recentSince}::timestamptz)
        AND m.created_at <= ${firstCurrent}::timestamptz
        AND m.message_type = 'TEXT'
        AND (m.direction = 'INBOUND' OR (m.direction = 'OUTBOUND' AND m.status IN ('DELIVERED', 'READ')))
        AND (${rawSourceWatermark}::timestamptz IS NULL OR (
          m.created_at > ${rawSourceWatermark}::timestamptz
          AND (m.direction = 'OUTBOUND' OR m.provider_message_id IS NULL OR EXISTS (
            SELECT 1 FROM webhook_events receipt
            WHERE receipt.clinic_id = m.clinic_id AND receipt.provider = 'META'
              AND receipt.event_key = m.provider_message_id
              AND receipt.received_at > ${rawSourceWatermark}::timestamptz
          ))
        ))
      ORDER BY m.created_at DESC, m.id DESC LIMIT 16
    `;
    const privacySources = [
      ...turn.inputs.map(({ message }) => message),
      ...obligationRows.map(({ sourceInput }) => sourceInput.message),
      ...recent,
    ];
    const sourceArrivals = rawSourceWatermark
      ? await loadSourceArrivals(tx, scope.clinicId, privacySources)
      : new Map<string, Date>();
    const sourceVisibility = new Map(
      privacySources.map((message) => [
        message.id,
        isSourceAfterErasure(message, rawSourceWatermark, sourceArrivals),
      ]),
    );
    const visibleRecent = recent.filter((message) =>
      sourceVisibility.get(message.id),
    );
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
        // Redact against the full source: a span may contain only part of a
        // phone or email split across boundaries. Preserve the server span ID.
        excerpt: !sourceVisibility.get(row.sourceMessageId)
          ? memoryRedactedSource
          : redactConversationContacts(text) === text
            ? excerpt
            : '[contact-redacted source]',
        messageType: sourceInput.message.messageType,
      };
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
      10,
      options,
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
        [
          'inboundTiming',
          hash(inbound.map(({ id, receivedAt }) => ({ id, receivedAt }))),
        ],
        [
          'dialogue',
          hash(
            visibleRecent.map(
              ({
                id,
                direction,
                senderType,
                textBody,
                createdAt,
                providerMessageId,
              }) => ({
                id,
                direction,
                senderType,
                textBody,
                createdAt,
                providerMessageId,
              }),
            ),
          ),
        ],
        ['privacySources', hash([...sourceVisibility])],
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
        ['customerMeetings', hash(customerMeetings)],
        ['offeredSlots', hash(availableOffers)],
        ['customerName', hash(customerName)],
        ['memoryEpoch', String(lane.patient.memoryEpoch)],
      ]),
      leaseFence: fence.toString(),
    };
    return {
      status: 'READY' as const,
      turnId: turnId,
      hasCommittedActionResults: hasStoredActionResults(turn.segments),
      observedAt: now,
      runtimePin,
      revisions,
      patientMemoryEpoch: lane.patient.memoryEpoch,
      tombstoneWatermark,
      rawSourceWatermark,
      businessIdentity,
      // Published configuration describes capabilities, never live availability
      // or a committed appointment. Tools must still read and authorize those.
      bookingConfiguration: {
        bookable: booking.bookable,
        policy: booking.policy,
        meetingTypes: booking.meetingTypes,
        timezone: booking.timezone,
      },
      customerIdentity: {
        contactId: scope.contactId,
        name: customerName,
        hasPhone: Boolean(lane.patient.whatsappE164),
      },
      customerMeetings,
      offeredSlots: availableOffers,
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
      recentDialogue: visibleRecent.reverse().map((message) => ({
        id: message.id,
        direction: message.direction,
        senderType: message.senderType,
        status: message.status,
        createdAt: message.createdAt,
        text: redactConversationContacts(message.textBody ?? ''),
      })),
      // Raw spans are server evidence, not directly serialized into a prompt.
      inbound: spans,
      // Full-message redaction prevents a contact identifier split across
      // span boundaries from leaking. This block is not an external prompt.
      redactedInbound: inbound.map(({ id, text, receivedAt }) => ({
        id,
        receivedAt,
        text: sourceVisibility.get(id)
          ? redactConversationContacts(text)
          : memoryRedactedSource,
      })),
      warnings: conflictKeys.size
        ? ['MEMORY_CONFLICT_REQUIRES_CLARIFICATION']
        : [],
      // Quotes, live reads, semantic retrieval, token budgets and model-safe
      // rendering of all remaining blocks must be completed before cutover.
    };
  }
}
