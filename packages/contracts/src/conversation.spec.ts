import { describe, expect, it } from 'vitest';

import {
  conversationListQuerySchema,
  conversationMessagesQuerySchema,
  assignConversationSchema,
  conversationActionResultSchema,
  conversationTemplateOptionSchema,
  queuedManualMessageSchema,
  sendConversationTemplateSchema,
} from './conversation.js';

describe('conversation contracts', () => {
  it('validates bounded Inbox filters, paired message cursors and assignment authority', () => {
    expect(
      conversationListQuerySchema.parse({ limit: '25', mode: 'HUMAN' }),
    ).toMatchObject({ limit: 25 });
    expect(
      conversationListQuerySchema.safeParse({ clinicId: 'injected' }).success,
    ).toBe(false);
    expect(conversationListQuerySchema.safeParse({ limit: 101 }).success).toBe(
      false,
    );
    expect(
      conversationListQuerySchema.safeParse({ mode: 'OTHER' }).success,
    ).toBe(false);
    expect(
      conversationMessagesQuerySchema.safeParse({
        before: '2026-10-21T00:00:00Z',
      }).success,
    ).toBe(false);
    expect(
      conversationMessagesQuerySchema.safeParse({
        beforeId: '22222222-2222-4222-8222-222222222222',
      }).success,
    ).toBe(false);
    expect(
      conversationMessagesQuerySchema.safeParse({ limit: 201 }).success,
    ).toBe(false);
    expect(assignConversationSchema.parse({ userId: null })).toEqual({
      userId: null,
    });
    expect(
      assignConversationSchema.safeParse({ userId: null, clinicId: 'injected' })
        .success,
    ).toBe(false);
  });
  it('accepts a serialized human handoff result', () => {
    expect(
      conversationActionResultSchema.parse({
        assignedUserId: null,
        botState: 'HANDOFF',
        clinicId: '11111111-1111-4111-8111-111111111111',
        handoffRequestedAt: '2026-08-08T06:00:00.000Z',
        takenOverAt: '2026-08-08T06:00:00.000Z',
        takenOverByUserId: '33333333-3333-4333-8333-333333333333',
        id: '22222222-2222-4222-8222-222222222222',
        mode: 'HUMAN',
        status: 'OPEN',
      }),
    ).toMatchObject({ mode: 'HUMAN' });
  });

  it('keeps manual reply acknowledgements limited to queued messages', () => {
    expect(
      queuedManualMessageSchema.safeParse({
        id: '33333333-3333-4333-8333-333333333333',
        status: 'SENT',
      }).success,
    ).toBe(false);
  });

  it('marks server-filtered conversation templates as approved Meta utility evidence', () => {
    expect(
      conversationTemplateOptionSchema.parse({
        id: '33333333-3333-4333-8333-333333333333',
        languageCode: 'en_US',
        name: 'patient_contact',
        preview: 'Please reply to continue this conversation.',
      }),
    ).toEqual({
      approvalStatus: 'APPROVED',
      category: 'UTILITY',
      id: '33333333-3333-4333-8333-333333333333',
      languageCode: 'en_US',
      name: 'patient_contact',
      preview: 'Please reply to continue this conversation.',
      provider: 'META',
      purpose: 'PATIENT_CONTACT',
    });
  });

  it('rejects an invalid template send identifier', () => {
    expect(
      sendConversationTemplateSchema.safeParse({ templateId: 'not-an-id' })
        .success,
    ).toBe(false);
  });
});
