import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';

import { ConversationAutomationService } from './conversation-automation.service.js';
import type { ConversationStateMachine } from './conversation-state-machine.js';

describe('ConversationAutomationService', () => {
  it('never invokes bot transitions or writes state in HUMAN mode', async () => {
    const transition = vi.fn();
    const service = new ConversationAutomationService(
      new ConfigService({ CONVERSATION_INACTIVITY_MINUTES: '30' }),
      {} as never,
      {} as never,
      {} as never,
      { transition } as unknown as ConversationStateMachine,
      {} as never,
    );
    const updateMany = vi.fn();
    const result = await service.processInbound(
      { conversation: { updateMany } } as never,
      {
        botContextJson: {},
        botState: 'HANDOFF',
        clinicId: '11111111-1111-4111-8111-111111111111',
        id: '22222222-2222-4222-8222-222222222222',
        lastInboundAt: null,
        mode: 'HUMAN',
        patientId: '33333333-3333-4333-8333-333333333333',
      },
      { text: 'menu', type: 'TEXT' },
      new Date('2026-08-08T05:00:00.000Z'),
    );
    expect(result).toEqual({ status: 'BYPASSED_HUMAN' });
    expect(transition).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });
});
