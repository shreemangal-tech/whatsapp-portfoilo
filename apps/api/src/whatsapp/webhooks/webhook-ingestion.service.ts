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
import { serializeProviderEvent } from '../provider/provider-event.js';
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

interface PendingWebhookJob {
  data: WebhookJobData;
  replay: boolean;
}

@Injectable()
export class WebhookIngestionService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(WebhookIngestionService.name);
  private recoveryTimer?: NodeJS.Timeout;
  private recoveryRunning = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly credentialCipher: CredentialCipher,
    private readonly config: ConfigService,
    @Inject(MESSAGING_PROVIDER)
    private readonly provider: MessagingProvider,
    @Inject(WEBHOOK_QUEUE) private readonly queue: WebhookQueue,
  ) {}

  onApplicationBootstrap(): void {
    // Only the dedicated worker reconciles missing jobs. BullMQ job IDs
    // deduplicate work across workers and normal Meta webhook redeliveries.
    if (this.config.get<string>('QUEUE_WORKERS_ENABLED') !== 'true') return;
    this.recoveryTimer = setInterval(
      () => void this.reconcileReceived().catch((error: unknown) => {
        this.logger.error({
          event: 'WHATSAPP_WEBHOOK_RECOVERY_SCAN_FAILED',
          errorClass: error instanceof Error ? error.name : 'unknown',
        });
      }),
      30_000,
    ).unref();
    void this.reconcileReceived().catch((error: unknown) => {
      this.logger.error({
        event: 'WHATSAPP_WEBHOOK_RECOVERY_SCAN_FAILED',
        errorClass: error instanceof Error ? error.name : 'unknown',
      });
    });
  }

  onApplicationShutdown(): void {
    if (this.recoveryTimer) clearInterval(this.recoveryTimer);
  }

  /** Recover durable RECEIVED events after an API crash or Redis outage.
   * Never replay already PROCESSED / IGNORED / FAILED events automatically. */
  async reconcileReceived(now = new Date()): Promise<void> {
    if (this.recoveryRunning) return;
    this.recoveryRunning = true;
    try {
      const pending = await this.database.client.webhookEvent.findMany({
        where: {
          provider: META_PROVIDER_NAME,
          processingStatus: 'RECEIVED',
          receivedAt: { lt: new Date(now.getTime() - 60_000) },
          whatsappConnection: { connectionStatus: 'CONNECTED' },
        },
        select: {
          clinicId: true,
          id: true,
          whatsappConnectionId: true,
        },
        orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
        take: 100,
      });
      for (const event of pending) {
        const job = {
          clinicId: event.clinicId,
          webhookEventId: event.id,
          whatsappConnectionId: event.whatsappConnectionId,
        };
        try {
          await (this.queue.replay?.(job) ?? this.queue.enqueue(job));
          this.logger.log({
            event: 'WHATSAPP_RECEIVED_WEBHOOK_RECOVERY_CHECKED',
            clinicId: event.clinicId,
            webhookEventId: event.id,
          });
        } catch {
          this.logger.warn({
            event: 'WHATSAPP_RECEIVED_WEBHOOK_RECOVERY_ENQUEUE_FAILED',
            clinicId: event.clinicId,
            webhookEventId: event.id,
          });
        }
      }
    } finally {
      this.recoveryRunning = false;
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
        event: 'WHATSAPP_WEBHOOK_ENQUEUE_FAILED',
        receivedEvents: providerEvents.length,
        pendingJobs: jobs.length,
      });
      throw webhookQueueUnavailable();
    }
    this.logger.log({
      event: 'WHATSAPP_WEBHOOK_ACCEPTED',
      receivedEvents: providerEvents.length,
      duplicateEvents: duplicateCount,
      queuedJobs: jobs.length,
    });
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
