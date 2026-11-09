import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { parseStoredProviderEvent } from '@clinic/whatsapp';
import { webhookProcessingStatusSchema } from '@clinic/contracts';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { AuthRateLimiter } from '../identity/auth-rate-limiter.js';
import { nativeWebhookKey } from './webhook.service.js';
import {
  webhookMetadataSchema,
  type NativeWebhookRecord,
} from './webhook-records.js';
import {
  MessageProjectionError,
  processingLaneSchema,
  scopedMessageKey,
} from './message-records.js';
import type { FirebaseMessageProjectionService } from './message-projection.service.js';

const idSchema = z.string().regex(/^[a-f0-9]{64}$/);
const invalid = () =>
  new BackendError(
    400,
    'INVALID_WEBHOOK_PROCESSING_INPUT',
    'Webhook processing data is invalid.',
  );
export class FirebaseWebhookProcessor {
  private readonly limiter: AuthRateLimiter;
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly projection: FirebaseMessageProjectionService,
    private readonly now = () => new Date(),
  ) {
    this.limiter = new AuthRateLimiter(db, () => this.now().getTime());
  }
  async status(actor: FirebaseActor, clinicId: string, rawId: unknown) {
    const id = idSchema.safeParse(rawId);
    if (!id.success) throw invalid();
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, clinicId, ['WHATSAPP_MANAGE']);
      const row = await this.scoped(tx, clinicId, id.data);
      return this.result(row);
    });
  }
  async retry(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    raw: unknown = {},
    operationalId?: string,
  ) {
    const id = idSchema.safeParse(rawId);
    if (
      !id.success ||
      !z.strictObject({}).safeParse(raw).success ||
      (operationalId !== undefined &&
        !z.uuid().safeParse(operationalId).success)
    )
      throw invalid();
    await this.limiter.consume('webhook-event-retry', actor.uid);
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, clinicId, ['WHATSAPP_MANAGE']);
      const row = await this.scoped(tx, clinicId, id.data);
      if (
        row.processingStatus !== 'FAILED' ||
        row.workPending ||
        row.payloadJson === null ||
        row.suppressionReason !== null ||
        row.attempts > Number.MAX_SAFE_INTEGER - 5 ||
        row.retryBudget > Number.MAX_SAFE_INTEGER - 5
      )
        throw new BackendError(
          409,
          'WEBHOOK_RETRY_NOT_AVAILABLE',
          'Only a terminal failed event can be queued for recovery.',
        );
      const at = this.now().toISOString();
      const after = webhookMetadataSchema.parse({
        ...row,
        processingStatus: 'RECEIVED',
        terminalFailure: false,
        workPending: true,
        retryBudget: row.attempts + 5,
        failureCode: null,
        leaseId: null,
        leaseUntil: null,
        nextAttemptAt: at,
        updatedAt: at,
      });
      tx.set(this.ref(row.id), after);
      tx.create(this.db.doc(`clinics/${clinicId}/auditLogs/${randomUUID()}`), {
        clinicId,
        actorType: 'USER',
        actorUserId: actor.user.id,
        action: operationalId
          ? 'OPERATION_REPLAY_QUEUED'
          : 'WEBHOOK_EVENT_RETRY_REQUESTED',
        entityType: 'WEBHOOK_EVENT',
        entityId: operationalId ?? row.id,
        ...(operationalId
          ? {
              before: { status: 'FAILED' },
              after: { status: 'QUEUED', sourceWebhookId: row.id },
            }
          : {}),
        priorAttempts: row.attempts,
        priorFailureCode: row.failureCode,
        retryBudget: after.retryBudget,
        createdAt: at,
      });
      return this.result(after);
    });
  }
  async run(rawId: string) {
    const id = idSchema.safeParse(rawId);
    if (!id.success) return;
    const lease = await this.claim(id.data);
    if (!lease) return;
    try {
      await this.apply(id.data, lease);
    } catch (error) {
      const code =
        error instanceof MessageProjectionError
          ? error.code
          : error instanceof z.ZodError
            ? 'WEBHOOK_DATA_INVALID'
            : error instanceof BackendError
              ? error.code
              : 'WEBHOOK_PROCESSING_FAILED';
      const retryable =
        error instanceof MessageProjectionError
          ? error.retryable
          : error instanceof z.ZodError
            ? false
            : error instanceof BackendError
              ? error.status >= 500
              : true;
      await conditionalTransaction(this.db, async (tx) => {
        const row = await this.load(tx, id.data);
        if (row?.processingStatus !== 'PROCESSING' || row.leaseId !== lease)
          return;
        const pending = retryable && row.attempts < row.retryBudget;
        const lane = await this.lane(tx, row);
        if (lane.data.ownerEventId === row.id && lane.data.leaseId === lease)
          tx.update(lane.ref, {
            ownerEventId: null,
            leaseId: null,
            leaseUntil: null,
          });
        tx.update(this.ref(row.id), {
          processingStatus: 'FAILED',
          failureCode: code,
          workPending: pending,
          terminalFailure: !pending,
          leaseId: null,
          leaseUntil: null,
          nextAttemptAt: new Date(
            this.now().getTime() +
              Math.min(
                600000,
                30000 * 2 ** Math.min(5, Math.max(0, row.attempts - 1)),
              ),
          ).toISOString(),
          updatedAt: this.now().toISOString(),
        });
      });
    }
  }
  /** Trusted worker boundary; HTTP callers can only inspect or queue a scoped retry. */
  async claim(rawId: string) {
    const id = idSchema.parse(rawId),
      leaseId = randomUUID();
    return conditionalTransaction(this.db, async (tx) => {
      const row = await this.load(tx, id);
      if (
        !row ||
        !row.workPending ||
        !['RECEIVED', 'FAILED', 'PROCESSING'].includes(row.processingStatus) ||
        Date.parse(row.nextAttemptAt) > this.now().getTime() ||
        (row.processingStatus === 'PROCESSING' &&
          row.leaseUntil !== null &&
          Date.parse(row.leaseUntil) > this.now().getTime())
      )
        return null;
      const lane = await this.lane(tx, row);
      if (
        lane.data.ownerEventId !== null &&
        lane.data.leaseUntil !== null &&
        Date.parse(lane.data.leaseUntil) > this.now().getTime()
      ) {
        if (row.processingLane === null)
          tx.update(this.ref(id), { processingLane: lane.ref.id });
        return null;
      }
      const until = new Date(this.now().getTime() + 120000).toISOString();
      if (row.attempts >= row.retryBudget) {
        tx.set(lane.ref, {
          clinicId: row.clinicId,
          phoneNumberId: row.phoneNumberId,
          ownerEventId: null,
          leaseId: null,
          leaseUntil: null,
        });
        tx.update(this.ref(id), {
          processingStatus: 'FAILED',
          failureCode: 'WEBHOOK_RETRY_BUDGET_EXHAUSTED',
          workPending: false,
          terminalFailure: true,
          leaseId: null,
          leaseUntil: null,
          updatedAt: this.now().toISOString(),
        });
        return null;
      }
      tx.update(this.ref(id), {
        processingStatus: 'PROCESSING',
        processingLane: lane.ref.id,
        attempts: row.attempts + 1,
        leaseId,
        leaseUntil: until,
        nextAttemptAt: until,
        updatedAt: this.now().toISOString(),
      });
      tx.set(lane.ref, {
        clinicId: row.clinicId,
        phoneNumberId: row.phoneNumberId,
        ownerEventId: row.id,
        leaseId,
        leaseUntil: until,
      });
      return leaseId;
    });
  }
  private async apply(id: string, lease: string) {
    await conditionalTransaction(this.db, async (tx) => {
      const row = await this.load(tx, id);
      if (
        row?.processingStatus !== 'PROCESSING' ||
        row.leaseId !== lease ||
        row.leaseUntil === null ||
        Date.parse(row.leaseUntil) <= this.now().getTime()
      )
        return;
      const lane = await this.lane(tx, row);
      if (
        lane.data.ownerEventId !== row.id ||
        lane.data.leaseId !== lease ||
        lane.data.leaseUntil === null ||
        Date.parse(lane.data.leaseUntil) <= this.now().getTime()
      )
        return;
      const event = parseStoredProviderEvent(row.payloadJson);
      if (
        row.id !== nativeWebhookKey(row.eventKey) ||
        event.providerEventId !== row.eventKey ||
        event.phoneNumberId !== row.phoneNumberId
      )
        throw new MessageProjectionError('WEBHOOK_EVENT_IDENTITY_MISMATCH');
      const plan = await this.projection.prepare(tx, row, event),
        at = this.now().toISOString();
      plan.apply();
      tx.update(lane.ref, {
        ownerEventId: null,
        leaseId: null,
        leaseUntil: null,
      });
      tx.update(this.ref(id), {
        processingStatus:
          plan.suppressionReason === null ? 'PROCESSED' : 'SUPPRESSED',
        suppressionReason: plan.suppressionReason,
        ...(plan.suppressionReason === null ? {} : { payloadJson: null }),
        conversationId: plan.conversationId,
        messageId: plan.messageId,
        automationDisposition: plan.automationDisposition,
        automationBlockedReason: plan.automationBlockedReason,
        processedAt: at,
        routingVerified: true,
        workPending: false,
        failureCode: null,
        terminalFailure: false,
        leaseId: null,
        leaseUntil: null,
        updatedAt: at,
      });
    });
  }
  private async load(tx: ConditionalTransaction, id: string) {
    const doc = await tx.get(this.ref(id));
    if (!doc.exists) return null;
    const row = webhookMetadataSchema.parse(doc.data());
    if (row.id !== id)
      throw new MessageProjectionError('WEBHOOK_EVENT_IDENTITY_MISMATCH');
    return row;
  }
  private async scoped(
    tx: ConditionalTransaction,
    clinicId: string,
    id: string,
  ) {
    const row = await this.load(tx, id);
    if (row?.clinicId !== clinicId)
      throw new BackendError(
        404,
        'WEBHOOK_EVENT_NOT_FOUND',
        'Webhook event was not found in this clinic.',
      );
    return row;
  }
  private result(row: NativeWebhookRecord) {
    return webhookProcessingStatusSchema.parse({
      ...row,
      retryable: row.workPending,
      manualRetryAllowed: row.processingStatus === 'FAILED' && !row.workPending,
    });
  }
  private ref(id: string) {
    return this.db.doc('whatsappWebhookEvents/' + id);
  }
  private async lane(tx: ConditionalTransaction, row: NativeWebhookRecord) {
    let key = row.processingLane;
    if (key === null) {
      try {
        const event = parseStoredProviderEvent(row.payloadJson);
        key = scopedMessageKey(
          row.clinicId,
          row.phoneNumberId,
          event.type === 'INBOUND_MESSAGE'
            ? event.fromE164
            : event.recipientE164,
        );
      } catch {
        key = scopedMessageKey(row.clinicId, row.phoneNumberId, row.id);
      }
    }
    const ref = this.db.doc('whatsappProcessingLanes/' + key),
      snapshot = await tx.get(ref);
    const data = snapshot.exists
      ? processingLaneSchema.parse(snapshot.data())
      : {
          clinicId: row.clinicId,
          phoneNumberId: row.phoneNumberId,
          ownerEventId: null,
          leaseId: null,
          leaseUntil: null,
        };
    if (
      data.clinicId !== row.clinicId ||
      data.phoneNumberId !== row.phoneNumberId
    )
      throw new MessageProjectionError('WEBHOOK_LANE_IDENTITY_MISMATCH');
    return { ref, data };
  }
  async drainLane(rawId: string) {
    const id = idSchema.safeParse(rawId);
    if (!id.success) return;
    const lane = processingLaneSchema.safeParse(
      (await this.db.doc('whatsappProcessingLanes/' + id.data).get()).data(),
    );
    if (
      !lane.success ||
      (lane.data.ownerEventId !== null &&
        lane.data.leaseUntil !== null &&
        Date.parse(lane.data.leaseUntil) > this.now().getTime())
    )
      return;
    const rows = await this.db
      .collection('whatsappWebhookEvents')
      .where('processingLane', '==', id.data)
      .where('clinicId', '==', lane.data.clinicId)
      .where('workPending', '==', true)
      .where('nextAttemptAt', '<=', this.now().toISOString())
      .orderBy('nextAttemptAt')
      .limit(1)
      .get();
    for (const row of rows.docs) await this.run(row.id);
  }
  async drain() {
    const rows = await this.db
      .collection('whatsappWebhookEvents')
      .where('workPending', '==', true)
      .where('nextAttemptAt', '<=', this.now().toISOString())
      .orderBy('nextAttemptAt')
      .limit(25)
      .get();
    const deadline = Date.now() + 240000;
    for (const row of rows.docs) {
      if (Date.now() >= deadline) break;
      await this.run(row.id);
    }
  }
}
