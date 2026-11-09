import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  MessagingProviderError,
  whatsappConnectionReadiness,
  type MessagingProvider,
} from '@clinic/whatsapp';
import { z } from 'zod';
import { BackendError } from '../errors.js';
import type { FirebaseWhatsAppConnectionService } from './connection.service.js';
import { nativeMessageSchema } from './message-records.js';
import { webhookMetadataSchema } from './webhook-records.js';
import { nativeWebhookKey } from './webhook.service.js';
import { readReceiptSchema } from './read-receipt-records.js';

const failure = (code: string, status = 409) =>
  new BackendError(
    status,
    code,
    'The provider read acknowledgement is unavailable.',
  );
type Receipt = z.infer<typeof readReceiptSchema>;

export class FirebaseReadReceiptWorker {
  constructor(
    readonly db: Firestore,
    readonly connections: FirebaseWhatsAppConnectionService,
    readonly provider: Pick<MessagingProvider, 'markRead'> | null,
    readonly appId: string | null,
    readonly now = () => new Date(),
  ) {}

  private async authorize(tx: ConditionalTransaction, row: Receipt) {
    const source = webhookMetadataSchema.parse(
      (await tx.get(this.db.doc('whatsappWebhookEvents/' + row.id))).data(),
    );
    if (
      source.id !== row.id ||
      source.clinicId !== row.clinicId ||
      source.connectionId !== row.connectionId ||
      source.messageId !== row.messageId ||
      source.appId !== row.appId ||
      source.phoneNumberId !== row.phoneNumberId ||
      source.eventKey !== row.providerMessageId ||
      nativeWebhookKey(source.eventKey) !== row.id ||
      !source.routingVerified ||
      source.processingStatus !== 'PROCESSED'
    )
      throw failure('READ_RECEIPT_SOURCE_INVALID');
    const message = nativeMessageSchema.parse(
      (
        await tx.get(
          this.db.doc(`clinics/${row.clinicId}/messages/${row.messageId}`),
        )
      ).data(),
    );
    if (
      message.id !== row.messageId ||
      message.clinicId !== row.clinicId ||
      message.connectionId !== row.connectionId ||
      message.providerAppId !== row.appId ||
      message.phoneNumberId !== row.phoneNumberId ||
      message.providerMessageId !== row.providerMessageId ||
      message.conversationId !== source.conversationId ||
      message.direction !== 'INBOUND' ||
      message.senderType !== 'PATIENT'
    )
      throw failure('READ_RECEIPT_SOURCE_INVALID');
    const clinic = z
      .object({
        id: z.uuid(),
        status: z.string(),
        deletedAt: z.iso.datetime().nullable(),
      })
      .parse((await tx.get(this.db.doc('clinics/' + row.clinicId))).data());
    if (
      clinic.id !== row.clinicId ||
      clinic.status !== 'ACTIVE' ||
      clinic.deletedAt !== null
    )
      throw failure('CLINIC_UNAVAILABLE');
    if (!this.provider || !this.appId)
      throw failure('WHATSAPP_PROVIDER_UNAVAILABLE', 503);
    const connection = await this.connections.load(tx, row.clinicId);
    if (
      connection?.id !== row.connectionId ||
      connection.providerAppId !== row.appId ||
      row.appId !== this.appId ||
      connection.phoneNumberId !== row.phoneNumberId ||
      connection.callbackAppId !== row.appId ||
      connection.providerReviewRequired ||
      connection.operationId ||
      connection.signupSessionId ||
      whatsappConnectionReadiness(connection).length
    )
      throw failure('WHATSAPP_CONNECTION_CHANGED');
    await this.connections.verifyClaims(tx, row.clinicId, connection);
    try {
      return {
        accessToken: this.connections.decrypt(connection).accessToken,
        phoneNumberId: connection.phoneNumberId,
      };
    } catch {
      throw failure('PROVIDER_CREDENTIAL_UNAVAILABLE');
    }
  }

  async run(id: string) {
    if (!/^[a-f0-9]{64}$/.test(id)) return;
    const ref = this.db.doc('whatsappReadReceiptJobs/' + id);
    const claim = await conditionalTransaction(this.db, async (tx) => {
      const doc = await tx.get(ref);
      if (!doc.exists) return null;
      const parsed = readReceiptSchema.safeParse(doc.data()),
        at = this.now().toISOString();
      if (!parsed.success || parsed.data.id !== id) {
        tx.update(ref, {
          status: 'FAILED',
          workPending: false,
          failureCode: 'READ_RECEIPT_DATA_INVALID',
          updatedAt: at,
        });
        return null;
      }
      const row = parsed.data;
      if (!row.workPending || row.nextAttemptAt > at) return null;
      if (
        row.status === 'DISPATCHING' &&
        row.leaseUntil !== null &&
        row.leaseUntil > at
      )
        return null;
      if (row.attempts >= 5) {
        tx.update(ref, {
          status: 'FAILED',
          workPending: false,
          failureCode: 'READ_RECEIPT_ATTEMPTS_EXHAUSTED',
          updatedAt: at,
        });
        return null;
      }
      if (!['PENDING', 'DISPATCHING'].includes(row.status)) return null;
      let connection;
      try {
        connection = await this.authorize(tx, row);
      } catch (error) {
        if (!(error instanceof BackendError) && !(error instanceof z.ZodError))
          throw error;
        const retry =
          error instanceof BackendError &&
          error.status >= 500 &&
          row.attempts < 4;
        tx.update(ref, {
          status: retry ? 'PENDING' : 'FAILED',
          workPending: retry,
          attempts: row.attempts + 1,
          failureCode:
            error instanceof BackendError
              ? error.code
              : 'READ_RECEIPT_DATA_INVALID',
          nextAttemptAt: new Date(this.now().getTime() + 60000).toISOString(),
          leaseId: null,
          leaseUntil: null,
          updatedAt: at,
        });
        return null;
      }
      const leaseId = randomUUID(),
        until = new Date(this.now().getTime() + 120000).toISOString();
      tx.update(ref, {
        status: 'DISPATCHING',
        attempts: row.attempts + 1,
        leaseId,
        leaseUntil: until,
        nextAttemptAt: until,
        updatedAt: at,
      });
      return {
        leaseId,
        connection,
        providerMessageId: row.providerMessageId,
        attempt: row.attempts + 1,
      };
    });
    if (!claim) return;
    let code: string | null = null,
      retryable = false;
    try {
      if (!this.provider) throw failure('WHATSAPP_PROVIDER_UNAVAILABLE', 503);
      await this.provider.markRead({
        connection: claim.connection,
        providerMessageId: claim.providerMessageId,
      });
    } catch (error) {
      code =
        error instanceof MessagingProviderError
          ? error.code
          : 'READ_RECEIPT_PROVIDER_FAILED';
      // Retrying this same read acknowledgement cannot send another message.
      retryable = !(error instanceof MessagingProviderError) || error.retryable;
    }
    await conditionalTransaction(this.db, async (tx) => {
      const row = readReceiptSchema.parse((await tx.get(ref)).data());
      if (
        row.id !== id ||
        row.leaseId !== claim.leaseId ||
        row.status !== 'DISPATCHING'
      )
        return;
      const retry = code !== null && retryable && claim.attempt < 5;
      tx.update(ref, {
        status: code === null ? 'SUCCEEDED' : retry ? 'PENDING' : 'FAILED',
        workPending: retry,
        failureCode: code,
        leaseId: null,
        leaseUntil: null,
        nextAttemptAt: new Date(
          this.now().getTime() + Math.min(300000, 1000 * 2 ** claim.attempt),
        ).toISOString(),
        updatedAt: this.now().toISOString(),
      });
    });
  }

  async drain() {
    const due = await this.db
      .collection('whatsappReadReceiptJobs')
      .where('workPending', '==', true)
      .where('nextAttemptAt', '<=', this.now().toISOString())
      .orderBy('nextAttemptAt')
      .limit(25)
      .get();
    const results = await Promise.allSettled(
      due.docs.map((doc) => this.run(doc.id)),
    );
    const failures = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as unknown] : [],
    );
    if (failures.length)
      throw new AggregateError(failures, 'READ_RECEIPT_RECOVERY_FAILED');
  }
}
