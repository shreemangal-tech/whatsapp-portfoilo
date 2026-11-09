import { describe, expect, it } from 'vitest';

import { ConversationLiveEvents } from './conversation-live-events.service.js';

describe('ConversationLiveEvents', () => {
  it('delivers only events for the subscribed clinic', () => {
    const events = new ConversationLiveEvents();
    const received: unknown[] = [];
    const subscription = events.forClinic('clinic-a').subscribe((event) => {
      received.push(event.data);
    });

    events.publish('clinic-b', 'CONVERSATION_UPDATED');
    events.publish(
      'clinic-a',
      'MESSAGE_STATUS_UPDATED',
      '11111111-1111-4111-8111-111111111111',
    );
    subscription.unsubscribe();

    expect(received).toHaveLength(2);
    expect(received[1]).toMatchObject({
      conversationId: '11111111-1111-4111-8111-111111111111',
      type: 'MESSAGE_STATUS_UPDATED',
    });
  });
});
