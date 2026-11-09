import {
  Injectable,
  Logger,
  type MessageEvent,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import { filter, interval, map, merge, Observable, of, Subject } from 'rxjs';

import type { ConversationLiveEvent } from '@clinic/contracts';

interface TenantConversationEvent extends ConversationLiveEvent {
  clinicId: string;
}

export const CONVERSATION_LIVE_EVENT_BUS = Symbol(
  'CONVERSATION_LIVE_EVENT_BUS',
);

export interface ConversationLiveEventBus {
  publish(
    clinicId: string,
    type: ConversationLiveEvent['type'],
    conversationId?: string,
  ): void;
  forClinic(clinicId: string): Observable<MessageEvent>;
}

@Injectable()
export class ConversationLiveEvents
  implements ConversationLiveEventBus, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(ConversationLiveEvents.name);
  private readonly events = new Subject<TenantConversationEvent>();
  private readonly channel = 'clinic:conversation-live-events:v1';
  private readonly publisher: Redis | null;
  private readonly subscriber: Redis | null;
  private subscriberReady: Promise<void> | null = null;

  constructor(@Optional() config?: ConfigService) {
    if (config === undefined) {
      this.publisher = null;
      this.subscriber = null;
      return;
    }
    const redisUrl =
      config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
    const protocol = new URL(redisUrl).protocol;
    if (protocol !== 'redis:' && protocol !== 'rediss:') {
      throw new Error('REDIS_URL must use the redis or rediss protocol.');
    }
    const options = { lazyConnect: true, maxRetriesPerRequest: 2 } as const;
    this.publisher = new Redis(redisUrl, options);
    this.subscriber = new Redis(redisUrl, options);
    this.subscriber.on('message', (channel, payload) => {
      if (channel !== this.channel) return;
      const event = this.parse(payload);
      if (event !== null) this.events.next(event);
    });
    this.subscriber.on('error', (error) => {
      this.logger.error(
        `Conversation event subscription failed: ${error.message}`,
      );
    });
    this.publisher.on('error', (error) => {
      this.logger.error(
        `Conversation event publication failed: ${error.message}`,
      );
    });
  }

  async onModuleInit(): Promise<void> {
    await this.ensureSubscriber();
  }

  onModuleDestroy(): void {
    this.subscriber?.disconnect();
    this.publisher?.disconnect();
    this.events.complete();
  }

  publish(
    clinicId: string,
    type: ConversationLiveEvent['type'],
    conversationId?: string,
  ): void {
    const event: TenantConversationEvent = {
      clinicId,
      ...(conversationId === undefined ? {} : { conversationId }),
      occurredAt: new Date().toISOString(),
      type,
    };
    if (this.publisher === null) {
      this.events.next(event);
      return;
    }
    void this.publishRedis(event);
  }

  forClinic(clinicId: string): Observable<MessageEvent> {
    const connected: MessageEvent = {
      data: {
        occurredAt: new Date().toISOString(),
        type: 'CONNECTED',
      },
      type: 'connected',
    };
    return merge(
      of(connected),
      this.events.pipe(
        filter((event) => event.clinicId === clinicId),
        map(({ clinicId: _clinicId, ...event }): MessageEvent => ({
          data: event,
          type: 'conversation',
        })),
      ),
      interval(25_000).pipe(
        map((): MessageEvent => ({
          data: { occurredAt: new Date().toISOString() },
          type: 'heartbeat',
        })),
      ),
    );
  }

  private async ensureSubscriber(): Promise<void> {
    const subscriber = this.subscriber;
    if (subscriber === null) return;
    this.subscriberReady ??= (async () => {
      if (subscriber.status === 'wait') await subscriber.connect();
      await subscriber.subscribe(this.channel);
    })();
    try {
      await this.subscriberReady;
    } catch (error: unknown) {
      this.subscriberReady = null;
      throw error;
    }
  }

  private async publishRedis(event: TenantConversationEvent): Promise<void> {
    const publisher = this.publisher;
    if (publisher === null) return;
    try {
      if (publisher.status === 'wait') await publisher.connect();
      await publisher.publish(this.channel, JSON.stringify(event));
    } catch (error: unknown) {
      this.logger.error(
        `Conversation event publication failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }

  private parse(payload: string): TenantConversationEvent | null {
    try {
      const value: unknown = JSON.parse(payload);
      if (
        typeof value !== 'object' ||
        value === null ||
        !('clinicId' in value) ||
        typeof value.clinicId !== 'string' ||
        !('occurredAt' in value) ||
        typeof value.occurredAt !== 'string' ||
        !('type' in value) ||
        (value.type !== 'CONVERSATION_UPDATED' &&
          value.type !== 'MESSAGE_STATUS_UPDATED')
      ) {
        return null;
      }
      const conversationId =
        'conversationId' in value && typeof value.conversationId === 'string'
          ? value.conversationId
          : undefined;
      return {
        clinicId: value.clinicId,
        ...(conversationId === undefined ? {} : { conversationId }),
        occurredAt: value.occurredAt,
        type: value.type,
      };
    } catch {
      return null;
    }
  }
}
