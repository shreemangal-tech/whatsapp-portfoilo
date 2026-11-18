import { describe, expect, it } from 'vitest';

import {
  buildInboxQuery,
  conversationStateLabel,
  earlierMessagesQuery,
  handoffWaitLabel,
  isHandoffOverdue,
  humanizeTemplateName,
  isNearThreadBottom,
  mergeEarlierMessages,
  needsStaffAttention,
  nextInboxSelection,
  nextLiveRetryDelay,
  relativeConversationTime,
} from './inbox-runtime';

describe('inbox runtime helpers', () => {
  it('marks only active unclaimed handoffs at or beyond their response target', () => {
    const now = Date.parse('2026-11-17T11:00:00.000Z');
    const handoff = {
      mode: 'HUMAN' as const,
      handoffRequestedAt: '2026-11-17T10:30:00.000Z',
      handoffDueAt: '2026-11-17T11:00:00.000Z',
      takenOverAt: null,
    };
    expect(isHandoffOverdue(handoff, now - 1)).toBe(false);
    expect(isHandoffOverdue(handoff, now)).toBe(true);
    expect(
      isHandoffOverdue({ ...handoff, takenOverAt: handoff.handoffDueAt }, now),
    ).toBe(false);
    expect(isHandoffOverdue({ ...handoff, handoffDueAt: null }, now)).toBe(
      false,
    );
  });

  it('uses the handoff request time for the displayed wait', () => {
    const now = Date.parse('2026-11-17T11:00:00.000Z');
    expect(handoffWaitLabel('2026-11-17T10:45:00.000Z', now)).toBe(
      'Awaiting owner 15 min',
    );
    expect(handoffWaitLabel('2026-11-16T11:00:00.000Z', now)).toBe(
      'Awaiting owner 1 day',
    );
    expect(handoffWaitLabel('2026-11-17T11:00:01.000Z', now)).toBe(
      'Awaiting owner less than a minute',
    );
    expect(handoffWaitLabel(null, now)).toBeNull();
  });

  it('uses the oldest rendered message as a composite history cursor', () => {
    expect(
      earlierMessagesQuery(
        [
          {
            createdAt: '2026-09-24T09:00:00.000Z',
            id: '11111111-1111-4111-8111-111111111111',
          },
          {
            createdAt: '2026-09-24T09:00:00.000Z',
            id: '22222222-2222-4222-8222-222222222222',
          },
        ],
        200,
      ),
    ).toBe(
      'before=2026-09-24T09%3A00%3A00.000Z&beforeId=11111111-1111-4111-8111-111111111111&limit=200',
    );
    expect(earlierMessagesQuery([], 200)).toBeNull();
  });

  it('prepends earlier messages without duplicating a boundary record', () => {
    expect(
      mergeEarlierMessages(
        [{ id: 'boundary' }, { id: 'latest' }],
        [{ id: 'oldest' }, { id: 'boundary' }],
      ),
    ).toEqual([{ id: 'oldest' }, { id: 'boundary' }, { id: 'latest' }]);
  });

  it('builds receptionist-friendly server filters', () => {
    expect(buildInboxQuery(' Asha ', 'all')).toBe('search=Asha');
    expect(buildInboxQuery('', 'needs_staff')).toBe('handoffOnly=true');
    expect(buildInboxQuery('', 'bot_active')).toBe('mode=BOT');
  });

  it('preserves an open chat when the current filtered list changes', () => {
    expect(
      nextInboxSelection('conversation-open', [
        { id: 'different-conversation' },
      ]),
    ).toBe('conversation-open');
    expect(
      nextInboxSelection('', [
        { id: 'first-conversation' },
        { id: 'second-conversation' },
      ]),
    ).toBe('first-conversation');
    expect(nextInboxSelection('', [])).toBe('');
  });

  it('backs off live reconnects with a bounded jitter', () => {
    expect(nextLiveRetryDelay(0, 0)).toBe(1_000);
    expect(nextLiveRetryDelay(1, 0)).toBe(2_000);
    expect(nextLiveRetryDelay(4, 0)).toBe(15_000);
    expect(nextLiveRetryDelay(9, 1)).toBe(18_000);
  });

  it('detects when staff are reading near the latest message', () => {
    expect(
      isNearThreadBottom({
        clientHeight: 500,
        scrollHeight: 1_000,
        scrollTop: 420,
      }),
    ).toBe(true);
    expect(
      isNearThreadBottom({
        clientHeight: 500,
        scrollHeight: 1_000,
        scrollTop: 200,
      }),
    ).toBe(false);
  });

  it('distinguishes a waiting handoff from a conversation already taken by staff', () => {
    const requestedAt = '2026-08-12T08:00:00.000Z';
    expect(
      needsStaffAttention({
        handoffRequestedAt: requestedAt,
        mode: 'HUMAN',
        takenOverAt: null,
      }),
    ).toBe(true);
    expect(
      needsStaffAttention({
        handoffRequestedAt: requestedAt,
        mode: 'HUMAN',
        takenOverAt: '2026-08-12T08:02:00.000Z',
      }),
    ).toBe(false);
  });

  it('uses plain conversation-state labels', () => {
    expect(
      conversationStateLabel({
        handoffRequestedAt: null,
        mode: 'BOT',
        takenOverAt: null,
      }),
    ).toBe('Bot active');
    expect(
      conversationStateLabel({
        handoffRequestedAt: '2026-08-12T08:00:00.000Z',
        mode: 'HUMAN',
        takenOverAt: null,
      }),
    ).toBe('Needs staff');
    expect(
      conversationStateLabel({
        handoffRequestedAt: '2026-08-12T08:00:00.000Z',
        mode: 'HUMAN',
        takenOverAt: '2026-08-12T08:02:00.000Z',
      }),
    ).toBe('Staff handling');
  });

  it('keeps conversation age useful as time passes', () => {
    const now = new Date('2026-08-12T10:00:00.000Z').getTime();
    expect(relativeConversationTime('2026-08-12T09:59:30.000Z', now)).toBe(
      'now',
    );
    expect(relativeConversationTime('2026-08-12T09:35:00.000Z', now)).toBe(
      '25m',
    );
    expect(relativeConversationTime('2026-08-12T07:00:00.000Z', now)).toBe(
      '3h',
    );
    expect(relativeConversationTime('2026-08-10T10:00:00.000Z', now)).toBe(
      '2d',
    );
  });

  it('turns provider template names into readable labels', () => {
    expect(humanizeTemplateName('patient_contact')).toBe('Patient Contact');
    expect(humanizeTemplateName('clinic-follow-up')).toBe('Clinic Follow Up');
  });
});
