import { ConfigService } from '@nestjs/config';
import { filter, firstValueFrom, timeout } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ConversationLiveEvents } from '../src/live-events/conversation-live-events.service.js';

if (process.env.REDIS_URL === undefined) {
  throw new Error('REDIS_URL is required for live event integration tests.');
}

describe('Redis conversation live events', () => {
  let publisher: ConversationLiveEvents;
  let subscriber: ConversationLiveEvents;

  beforeEach(async () => {
    const config = new ConfigService({ REDIS_URL: process.env.REDIS_URL });
    publisher = new ConversationLiveEvents(config);
    subscriber = new ConversationLiveEvents(config);
    await Promise.all([publisher.onModuleInit(), subscriber.onModuleInit()]);
  });

  afterEach(() => {
    publisher.onModuleDestroy();
    subscriber.onModuleDestroy();
  });

  it('delivers worker events across instances only to the matching clinic', async () => {
    const conversationId = '11111111-1111-4111-8111-111111111111';
    const received = firstValueFrom(
      subscriber.forClinic('clinic-a').pipe(
        filter((event) => event.type === 'conversation'),
        timeout({ first: 2_000 }),
      ),
    );

    publisher.publish('clinic-b', 'CONVERSATION_UPDATED');
    publisher.publish('clinic-a', 'MESSAGE_STATUS_UPDATED', conversationId);

    await expect(received).resolves.toMatchObject({
      data: {
        conversationId,
        type: 'MESSAGE_STATUS_UPDATED',
      },
      type: 'conversation',
    });
  });
});
