import { createHash } from 'node:crypto';

import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { Prisma } from '@clinic/database';

import { DatabaseService } from '../../database/database.service.js';
import { CredentialCipher } from '../credentials/credential-cipher.js';
import { META_PROVIDER_NAME } from '../meta/meta.constants.js';
import {
  MESSAGING_PROVIDER,
  type MessagingProvider,
  type ProviderEvent,
} from '../provider/messaging-provider.js';
import {
  parseStoredProviderEvent,
  serializeProviderEvent,
} from '../provider/provider-event.js';
import { findOutboundReceiptMessage } from '../processing/outbound-receipt-correlation.js';
import {
  invalidWebhookPayload,
  invalidWebhookSignature,
  invalidWebhookSubscription,
  webhookConnectionNotFound,
  webhookQueueUnavailable,
} from './webhook.errors.js';
import {
  WEBHOOK_QUEUE,
  type WebhookJobData,
  type WebhookQueue,
} from './webhook-queue.js';

export interface WebhookReceipt {
  accepted: true;
  duplicateCount: number;
  enqueuedCount: number;
}

interface ResolvedConnection {
  clinicId: string;
  connectionStatus:
    'CONNECTED' | 'DISABLED' | 'ERROR' | 'NOT_CONFIGURED' | 'PENDING';
  id: string;
}

const WEBHOOK_RECOVERY_BATCH_SIZE = 100;

interface RecoveryPosition {
  receivedAt: Date;
  id: string;
}

interface PendingWebhookJob {
  data: WebhookJobData;
  replay: boolean;
}

@Injectable()
export class WebhookIngestionService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(WebhookIngestionService.name);
  private recoveryTimer?: ReturnType<typeof setInterval>;
  private recoveryRunning = false;
  private recoveryPosition: RecoveryPosition | undefined;
  private receiptRecoveryPosition: RecoveryPosition | undefined;

  constructor(
    private readonly database: DatabaseService,
    private readonly credentialCipher: CredentialCipher,
    private readonly config: ConfigService,
    @Inject(MESSAGING_PROVIDER)
    private readonly provider: MessagingProvider,
    @Inject(WEBHOOK_QUEUE) private readonly queue: WebhookQueue,
  ) {}

  onApplicationBootstrap(): void {
    const enabled = this.config.get<string>('QUEUE_WORKERS_ENABLED');
    if (enabled !== 'true') return;
    const recover = () => {
      void this.reconcileReceived().catch(() => {
        this.logger.error({ event: 'WEBHOOK_RECOVERY_SCAN_FAILED' });
      });
    };
    this.recoveryTimer = setInterval(recover, 30_000);
    this.recoveryTimer.unref();
    recover();
  }

  onApplicationShutdown(): void {
    if (this.recoveryTimer) clearInterval(this.recoveryTimer);
  }

  async reconcileReceived(now = new Date()): Promise<void> {
    if (this.recoveryRunning) return;
    this.recoveryRunning = true;
    try {
      const pending = await this.database.client.webhookEvent.findMany({
        where: {
          processingStatus: 'RECEIVED',
          receivedAt: { lt: new Date(now.getTime() - 60_000) },
          whatsappConnection: {
            connectionStatus: 'CONNECTED',
            provider: META_PROVIDER_NAME,
          },
          ...(this.recoveryPosition
            ? {
                OR: [
                  { receivedAt: { gt: this.recoveryPosition.receivedAt } },
                  {
                    receivedAt: this.recoveryPosition.receivedAt,
                    id: { gt: this.recoveryPosition.id },
                  },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          clinicId: true,
          whatsappConnectionId: true,
          receivedAt: true,
          whatsappConnection: { select: { clinicId: true } },
        },
        orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
        take: WEBHOOK_RECOVERY_BATCH_SIZE,
      });
      // Advance even if a row is rejected, so one permanently stuck batch
      // cannot starve later events. Wrap on the next tick after the last page.
      const last = pending.at(-1);
      this.recoveryPosition =
        pending.length === WEBHOOK_RECOVERY_BATCH_SIZE && last
          ? { receivedAt: last.receivedAt, id: last.id }
          : undefined;
      for (const row of pending) {
        if (row.clinicId !== row.whatsappConnection.clinicId) {
          this.logger.error({
            event: 'WEBHOOK_RECOVERY_TENANT_MISMATCH',
            webhookEventId: row.id,
            clinicId: row.clinicId,
          });
          continue;
        }
        const job = {
          clinicId: row.clinicId,
          webhookEventId: row.id,
          whatsappConnectionId: row.whatsappConnectionId,
        };
        try {
          if (this.queue.replay) await this.queue.replay(job);
          else await this.queue.enqueue(job);
        } catch {
          this.logger.warn({
            event: 'WEBHOOK_RECOVERY_ENQUEUE_FAILED',
            ...job,
          });
        }
      }
      await this.reconcileUnmatchedReceipts(now);
    } finally {
      this.recoveryRunning = false;
    }
  }

  /** Runs under the existing recovery guard/timer; it only replays receipts. */
  private async reconcileUnmatchedReceipts(now: Date): Promise<void> {
    const pending = await this.database.client.webhookEvent.findMany({
      where: {
        provider: META_PROVIDER_NAME,
        processingStatus: 'FAILED',
        error: 'OUTBOUND_MESSAGE_NOT_FOUND',
        receivedAt: { lt: new Date(now.getTime() - 60_000) },
        // Past delivery can be reconciled even if the connection is now offline.
        whatsappConnection: { provider: META_PROVIDER_NAME },
        ...(this.receiptRecoveryPosition
          ? {
              OR: [
                { receivedAt: { gt: this.receiptRecoveryPosition.receivedAt } },
                {
                  receivedAt: this.receiptRecoveryPosition.receivedAt,
                  id: { gt: this.receiptRecoveryPosition.id },
                },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        clinicId: true,
        whatsappConnectionId: true,
        receivedAt: true,
        eventKey: true,
        payloadJson: true,
        whatsappConnection: { select: { clinicId: true, phoneNumberId: true } },
      },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      take: WEBHOOK_RECOVERY_BATCH_SIZE,
    });
    const last = pending.at(-1);
    this.receiptRecoveryPosition =
      pending.length === WEBHOOK_RECOVERY_BATCH_SIZE && last
        ? { receivedAt: last.receivedAt, id: last.id }
        : undefined;
    for (const row of pending) {
      let event: ProviderEvent;
      try {
        event = parseStoredProviderEvent(row.payloadJson);
      } catch {
        continue;
      }
      if (
        row.clinicId !== row.whatsappConnection.clinicId ||
        event.type !== 'MESSAGE_STATUS' ||
        event.providerEventId !== row.eventKey ||
        event.phoneNumberId !== row.whatsappConnection.phoneNumberId
      )
        continue;
      const message = await findOutboundReceiptMessage(
        this.database.client,
        row.clinicId,
        event,
      );
      if (message === null) {
        const purged =
          await this.database.client.purgedMessageReference.findFirst({
            where: {
              clinicId: row.clinicId,
              OR: [
                { providerMessageId: event.providerMessageId },
                ...(event.clientCorrelationId === undefined
                  ? []
                  : [{ messageId: event.clientCorrelationId }]),
              ],
            },
            select: { messageId: true },
          });
        if (purged === null) continue;
      }
      const job = {
        clinicId: row.clinicId,
        webhookEventId: row.id,
        whatsappConnectionId: row.whatsappConnectionId,
      };
      try {
        if (this.queue.replay) await this.queue.replay(job);
        else await this.queue.enqueue(job);
      } catch {
        this.logger.warn({
          event: 'WEBHOOK_RECEIPT_RECOVERY_ENQUEUE_FAILED',
          ...job,
        });
      }
    }
  }

  async verifySubscription(
    mode: string | undefined,
    verifyToken: string | undefined,
    challenge: string | undefined,
  ): Promise<string> {
    if (
      mode !== 'subscribe' ||
      verifyToken === undefined ||
      challenge === undefined ||
      verifyToken.length < 16 ||
      verifyToken.length > 512 ||
      challenge.length > 2_048
    ) {
      throw invalidWebhookSubscription();
    }
    const tokenHash = this.credentialCipher.hashLookup(verifyToken);
    const platformVerifyToken = this.config.get<string>(
      'META_WEBHOOK_VERIFY_TOKEN',
    );
    if (platformVerifyToken !== undefined) {
      if (
        platformVerifyToken.length < 16 ||
        !this.credentialCipher.matches(verifyToken, platformVerifyToken)
      ) {
        throw invalidWebhookSubscription();
      }
      const verifiedAt = new Date();
      await this.database.client.$transaction([
        this.database.client.whatsAppPlatformState.upsert({
          create: { callbackVerifiedAt: verifiedAt, provider: 'META' },
          update: { callbackVerifiedAt: verifiedAt },
          where: { provider: 'META' },
        }),
        this.database.client.whatsAppConnection.updateMany({
          data: { callbackVerifiedAt: verifiedAt },
          where: { connectionStatus: { not: 'DISABLED' }, provider: 'META' },
        }),
        this.database.client.whatsAppConnection.updateMany({
          data: { connectionStatus: 'CONNECTED' },
          where: {
            assetsStatus: 'VALIDATED',
            connectionStatus: { not: 'DISABLED' },
            credentialsStatus: 'VALIDATED',
            phoneRegistrationStatus: 'REGISTERED',
            provider: 'META',
            subscriptionStatus: 'SUBSCRIBED',
          },
        }),
      ]);
      return challenge;
    }
    const connection = await this.database.client.whatsAppConnection.findUnique(
      {
        where: {
          provider_verifyTokenHash: {
            provider: META_PROVIDER_NAME,
            verifyTokenHash: tokenHash,
          },
        },
      },
    );
    if (connection === null || connection.connectionStatus === 'DISABLED') {
      throw invalidWebhookSubscription();
    }
    let storedToken: string;
    try {
      storedToken = this.credentialCipher.decrypt(
        connection.verifyTokenCiphertext,
        connection.tokenKeyVersion,
      );
    } catch {
      throw invalidWebhookSubscription();
    }
    if (!this.credentialCipher.matches(verifyToken, storedToken)) {
      throw invalidWebhookSubscription();
    }
    await this.database.client.whatsAppConnection.update({
      data: {
        callbackVerifiedAt: new Date(),
        subscriptionStatus: 'CALLBACK_VERIFIED',
        subscriptionUpdatedAt: new Date(),
      },
      where: { id: connection.id },
    });
    return challenge;
  }

  async ingest(
    rawBody: Buffer | undefined,
    signature: string | undefined,
    payload: unknown,
  ): Promise<WebhookReceipt> {
    if (
      rawBody === undefined ||
      signature === undefined ||
      !this.provider.verifyWebhookSignature(rawBody, signature)
    ) {
      throw invalidWebhookSignature();
    }
    if (!this.isJsonObject(payload)) throw invalidWebhookPayload();
    const providerEvents = this.uniqueEvents(
      this.provider.parseWebhook(payload),
    );
    if (providerEvents.length === 0) {
      return { accepted: true, duplicateCount: 0, enqueuedCount: 0 };
    }
    const connections = await this.resolveConnections(providerEvents);
    const payloadHash = createHash('sha256').update(rawBody).digest('hex');
    const jobs: PendingWebhookJob[] = [];
    let duplicateCount = 0;

    for (const event of providerEvents) {
      const connection = connections.get(event.phoneNumberId);
      if (connection === undefined) throw webhookConnectionNotFound();
      if (connection.connectionStatus === 'DISABLED') continue;
      const existing = await this.database.client.webhookEvent.findUnique({
        where: {
          provider_eventKey: {
            eventKey: event.providerEventId,
            provider: META_PROVIDER_NAME,
          },
        },
      });
      let duplicate = existing !== null;
      const webhookEvent =
        existing ??
        (await this.database.client.webhookEvent
          .create({
            data: {
              clinicId: connection.clinicId,
              eventKey: event.providerEventId,
              payloadHash,
              payloadJson: serializeProviderEvent(
                event,
              ) as Prisma.InputJsonObject,
              provider: META_PROVIDER_NAME,
              whatsappConnectionId: connection.id,
            },
          })
          .catch(async (error: unknown) => {
            if (!this.isUniqueConflict(error)) throw error;
            duplicate = true;
            return this.database.client.webhookEvent.findUniqueOrThrow({
              where: {
                provider_eventKey: {
                  eventKey: event.providerEventId,
                  provider: META_PROVIDER_NAME,
                },
              },
            });
          }));
      if (
        webhookEvent.clinicId !== connection.clinicId ||
        webhookEvent.whatsappConnectionId !== connection.id
      ) {
        throw invalidWebhookPayload();
      }
      if (duplicate) duplicateCount += 1;
      if (
        webhookEvent.processingStatus === 'RECEIVED' ||
        webhookEvent.processingStatus === 'FAILED'
      ) {
        jobs.push({
          data: {
            clinicId: connection.clinicId,
            webhookEventId: webhookEvent.id,
            whatsappConnectionId: connection.id,
          },
          replay: duplicate || webhookEvent.processingStatus === 'FAILED',
        });
      }
    }

    await this.database.client.whatsAppConnection.updateMany({
      data: { lastWebhookAt: new Date() },
      where: { id: { in: [...connections.values()].map(({ id }) => id) } },
    });
    try {
      await Promise.all(
        jobs.map(({ data, replay }) =>
          replay && this.queue.replay !== undefined
            ? this.queue.replay(data)
            : this.queue.enqueue(data),
        ),
      );
    } catch {
      this.logger.warn({
        event: 'WEBHOOK_ENQUEUE_FAILED',
        jobCount: jobs.length,
      });
      throw webhookQueueUnavailable();
    }
    return {
      accepted: true,
      duplicateCount,
      enqueuedCount: jobs.length,
    };
  }

  private async resolveConnections(
    events: ProviderEvent[],
  ): Promise<Map<string, ResolvedConnection>> {
    const phoneNumberIds = [
      ...new Set(events.map((event) => event.phoneNumberId)),
    ];
    const connections = await this.database.client.whatsAppConnection.findMany({
      select: {
        clinicId: true,
        connectionStatus: true,
        id: true,
        phoneNumberId: true,
      },
      where: {
        phoneNumberId: { in: phoneNumberIds },
        provider: META_PROVIDER_NAME,
      },
    });
    if (connections.length !== phoneNumberIds.length) {
      throw webhookConnectionNotFound();
    }
    return new Map(
      connections.map((connection) => [connection.phoneNumberId, connection]),
    );
  }

  private uniqueEvents(events: ProviderEvent[]): ProviderEvent[] {
    const seen = new Set<string>();
    return events.filter((event) => {
      if (seen.has(event.providerEventId)) return false;
      seen.add(event.providerEventId);
      return true;
    });
  }

  private isJsonObject(
    value: unknown,
  ): value is Record<string, Prisma.InputJsonValue> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private isUniqueConflict(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }
}
