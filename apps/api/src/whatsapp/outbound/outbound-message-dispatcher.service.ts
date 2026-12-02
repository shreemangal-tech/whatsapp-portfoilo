import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { DatabaseService } from '../../database/database.service.js';
import { META_PROVIDER_NAME } from '../meta/meta.constants.js';
import { OutboundMessageProcessor } from './outbound-message-processor.service.js';
import {
  OUTBOUND_MESSAGE_QUEUE,
  type OutboundMessageQueue,
} from './outbound-message-queue.js';

const DISPATCH_INTERVAL_MS = 30_000;
const DISPATCH_BATCH_SIZE = 500;

interface PendingOutboundMessage {
  clinicId: string;
  messageId: string;
  whatsappConnectionId: string;
}

@Injectable()
export class OutboundMessageDispatcher
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(OutboundMessageDispatcher.name);
  private interval: ReturnType<typeof setInterval> | undefined;
  private reconciling = false;

  constructor(
    private readonly config: ConfigService,
    private readonly database: DatabaseService,
    @Inject(OUTBOUND_MESSAGE_QUEUE)
    private readonly queue: OutboundMessageQueue,
    private readonly processor: OutboundMessageProcessor,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.workersEnabled()) return;
    this.triggerReconcile();
    this.interval = setInterval(() => {
      this.triggerReconcile();
    }, DISPATCH_INTERVAL_MS);
    this.interval.unref();
  }

  onApplicationShutdown(): void {
    if (this.interval !== undefined) clearInterval(this.interval);
  }

  async reconcile(): Promise<void> {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      // PostgreSQL must account for abandoned claims even when Redis lost
      // their jobs. This only marks uncertainty; it never repeats a send.
      await this.processor.reconcileStrandedSends();
      const pending = await this.database.client.$queryRaw<
        PendingOutboundMessage[]
      >`
        SELECT
          message."clinic_id" AS "clinicId",
          message."id" AS "messageId",
          connection."id" AS "whatsappConnectionId"
        FROM "messages" AS message
        INNER JOIN "conversations" AS conversation
          ON conversation."clinic_id" = message."clinic_id"
          AND conversation."id" = message."conversation_id"
        INNER JOIN "whatsapp_connections" AS connection
          ON connection."clinic_id" = message."clinic_id"
          AND connection."phone_number_id" = conversation."whatsapp_phone_number_id"
          AND connection."provider" = ${META_PROVIDER_NAME}
          AND connection."connection_status" = 'CONNECTED'::"ConnectionStatus"
        WHERE message."direction" = 'OUTBOUND'::"MessageDirection"
          AND message."status" = 'QUEUED'::"MessageStatus"
          AND message."outbound_send_state" = 'NOT_STARTED'::"OutboundSendState"
          AND message."provider_message_id" IS NULL
        ORDER BY message."created_at" ASC, message."id" ASC
        LIMIT ${DISPATCH_BATCH_SIZE}
      `;

      for (const message of pending) {
        try {
          await this.queue.enqueue({
            clinicId: message.clinicId,
            messageId: message.messageId,
            whatsappConnectionId: message.whatsappConnectionId,
          });
          await this.database.client.$transaction([
            this.database.client.message.updateMany({
              data: { failureCode: null, failureMessage: null },
              where: {
                clinicId: message.clinicId,
                failureCode: 'OUTBOUND_QUEUE_UNAVAILABLE',
                id: message.messageId,
                outboundSendState: 'NOT_STARTED',
                status: 'QUEUED',
              },
            }),
            this.database.client.appointmentNotification.updateMany({
              data: { lastError: null },
              where: {
                clinicId: message.clinicId,
                lastError: 'OUTBOUND_QUEUE_UNAVAILABLE',
                messageId: message.messageId,
                status: 'QUEUED',
              },
            }),
          ]);
        } catch {
          this.logger.warn({
            event: 'OUTBOUND_DISPATCH_RETRY_PENDING',
            clinicId: message.clinicId,
            messageId: message.messageId,
          });
          await this.database.client.message.updateMany({
            data: {
              failureCode: 'OUTBOUND_QUEUE_UNAVAILABLE',
              failureMessage:
                'The outbound message queue is temporarily unavailable. Delivery will retry automatically.',
            },
            where: {
              clinicId: message.clinicId,
              id: message.messageId,
              outboundSendState: 'NOT_STARTED',
              status: 'QUEUED',
            },
          });
        }
      }
    } finally {
      this.reconciling = false;
    }
  }

  private triggerReconcile(): void {
    void this.reconcile().catch(() => {
      this.logger.error({ event: 'OUTBOUND_RECONCILIATION_FAILED' });
    });
  }

  private workersEnabled(): boolean {
    const configured = this.config.get<string>('QUEUE_WORKERS_ENABLED');
    if (configured === undefined) {
      return this.config.get<string>('NODE_ENV') !== 'test';
    }
    if (configured !== 'true' && configured !== 'false') {
      throw new Error('QUEUE_WORKERS_ENABLED must be true or false.');
    }
    return configured === 'true';
  }
}
