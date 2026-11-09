import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';

import {
  createConversationContext,
  parseConversationContext,
} from './conversation-state.js';
import { ConversationStateMachine } from './conversation-state-machine.js';
import { InteractionPayloadCodec } from './interaction-payload.codec.js';

const clinicId = '11111111-1111-4111-8111-111111111111';
const conversationId = '22222222-2222-4222-8222-222222222222';
const now = new Date('2026-08-08T05:00:00.000Z');
const codec = new InteractionPayloadCodec(
  new ConfigService({
    WHATSAPP_INTERACTION_SIGNING_SECRET: 's'.repeat(32),
  }),
);
const machine = new ConversationStateMachine(codec);

describe('ConversationStateMachine', () => {
  it('safely resets every workflow on global menu and greeting intents', () => {
    for (const text of ['menu', 'hi', 'hello', 'start']) {
      const result = transition({ state: 'BOOK_CONFIRM', text });
      expect(result).toMatchObject({
        requestHandoff: false,
        state: 'ROOT_MENU',
      });
      expect(result.context.bookingDraft).toEqual({
        date: null,
        doctorId: null,
        queueSessionId: null,
        quotedCurrency: null,
        quotedDurationMinutes: null,
        quotedFeeMinor: null,
        serviceId: null,
        slotStart: null,
      });
      expect(result.context.lastMenuAt).toBe(now.toISOString());
    }
  });

  it('enters strict handoff mode for global reception intents', () => {
    for (const text of ['reception', 'human', 'agent']) {
      expect(transition({ state: 'BOOK_SLOT', text })).toMatchObject({
        requestHandoff: true,
        state: 'HANDOFF',
      });
    }
  });

  it('moves through root-menu choices and deterministic back navigation', () => {
    expect(
      transition({ state: 'ROOT_MENU', text: 'Book Appointment' }).state,
    ).toBe('BOOK_SERVICE');
    expect(transition({ state: 'BOOK_CONFIRM', text: 'back' }).state).toBe(
      'BOOK_SLOT',
    );
    expect(transition({ state: 'BOOK_DATE', text: 'cancel' }).state).toBe(
      'ROOT_MENU',
    );
  });

  it('expires stale workflow context before processing the next message', () => {
    const context = createConversationContext(now);
    context.bookingDraft.serviceId = '33333333-3333-4333-8333-333333333333';
    const result = machine.transition({
      clinicId,
      content: { text: 'something else', type: 'TEXT' },
      context,
      conversationId,
      expired: true,
      now,
      state: 'BOOK_DATE',
    });
    expect(result.state).toBe('ROOT_MENU');
    expect(result.context.bookingDraft.serviceId).toBeNull();
  });

  it('accepts only signed, unexpired interaction payloads in their tenant scope', () => {
    const token = codec.encode({
      action: 'menu:services',
      clinicId,
      conversationId,
      entityId: '33333333-3333-4333-8333-333333333333',
      expiresAt: new Date(now.getTime() + 60_000),
      value: '2026-08-09',
    });
    expect(token.length).toBeLessThanOrEqual(200);
    expect(
      transition({
        content: { id: token, title: 'Services', type: 'BUTTON_REPLY' },
        state: 'ROOT_MENU',
      }).state,
    ).toBe('SHOW_SERVICES');
    expect(
      codec.decode(token, {
        clinicId: '44444444-4444-4444-8444-444444444444',
        conversationId,
        now,
      }),
    ).toBeNull();
    const tokenParts = token.split('|');
    const signature = Buffer.from(tokenParts[7] ?? '', 'base64url');
    signature[0] = (signature[0] ?? 0) ^ 1;
    tokenParts[7] = signature.toString('base64url');
    expect(
      codec.decode(tokenParts.join('.'), {
        clinicId,
        conversationId,
        now,
      }),
    ).toBeNull();
    expect(
      codec.decode(token, {
        clinicId,
        conversationId,
        now: new Date(now.getTime() + 120_000),
      }),
    ).toBeNull();
  });

  it('replaces malformed or unversioned stored context with V1 defaults', () => {
    expect(parseConversationContext({ version: 99 }, now)).toEqual(
      createConversationContext(now),
    );
  });

  it('preserves legacy V1 workflow context while defaulting quote fields safely', () => {
    expect(
      parseConversationContext(
        {
          bookingDraft: {
            date: '2026-08-09',
            doctorId: '33333333-3333-4333-8333-333333333333',
            serviceId: '44444444-4444-4444-8444-444444444444',
            slotStart: '2026-08-09T09:00:00.000Z',
          },
          lastMenuAt: null,
          selectedAppointmentId: null,
          stateUpdatedAt: now.toISOString(),
          version: 1,
        },
        now,
      ).bookingDraft,
    ).toMatchObject({
      date: '2026-08-09',
      doctorId: '33333333-3333-4333-8333-333333333333',
      quotedCurrency: null,
      quotedDurationMinutes: null,
      quotedFeeMinor: null,
      serviceId: '44444444-4444-4444-8444-444444444444',
      slotStart: '2026-08-09T09:00:00.000Z',
    });
  });

  it('fails closed for dynamic interactions when no signing key is configured', () => {
    const unconfigured = new InteractionPayloadCodec(new ConfigService({}));
    expect(
      unconfigured.decode('v1.payload.signature', {
        clinicId,
        conversationId,
        now,
      }),
    ).toBeNull();
    expect(() =>
      unconfigured.encode({
        action: 'menu:services',
        clinicId,
        conversationId,
        expiresAt: new Date(now.getTime() + 60_000),
      }),
    ).toThrow('is required');
  });
});

function transition({
  content,
  state,
  text,
}: {
  content?:
    | { id: string; title: string; type: 'BUTTON_REPLY' }
    | { text: string; type: 'TEXT' };
  state: 'BOOK_CONFIRM' | 'BOOK_DATE' | 'BOOK_SLOT' | 'ROOT_MENU';
  text?: string;
}) {
  return machine.transition({
    clinicId,
    content: content ?? { text: text ?? '', type: 'TEXT' },
    context: createConversationContext(now),
    conversationId,
    expired: false,
    now,
    state,
  });
}
