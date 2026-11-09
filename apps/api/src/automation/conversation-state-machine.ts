import { Inject, Injectable } from '@nestjs/common';

import type { ProviderInboundContent } from '../whatsapp/provider/messaging-provider.js';
import { InteractionPayloadCodec } from './interaction-payload.codec.js';
import {
  createConversationContext,
  type ConversationContext,
  type ConversationState,
} from './conversation-state.js';

export interface StateMachineInput {
  clinicId: string;
  content: ProviderInboundContent;
  context: ConversationContext;
  conversationId: string;
  expired: boolean;
  now: Date;
  state: ConversationState;
}

export interface StateMachineResult {
  context: ConversationContext;
  requestHandoff: boolean;
  state: ConversationState;
}

const menuActions: Readonly<Record<string, ConversationState>> = {
  'menu:address': 'SHOW_ADDRESS',
  'menu:book': 'BOOK_SERVICE',
  'menu:fees': 'SHOW_FEES',
  'menu:my_appointments': 'MY_APPOINTMENTS',
  'menu:services': 'SHOW_SERVICES',
  'menu:timings': 'SHOW_TIMINGS',
};

const textActions: Readonly<Record<string, ConversationState>> = {
  'book appointment': 'BOOK_SERVICE',
  'clinic address': 'SHOW_ADDRESS',
  'consultation fee': 'SHOW_FEES',
  'consultation fees': 'SHOW_FEES',
  'doctor timings': 'SHOW_TIMINGS',
  'my appointment': 'MY_APPOINTMENTS',
  'my appointments': 'MY_APPOINTMENTS',
  services: 'SHOW_SERVICES',
};

const backStates: Partial<Record<ConversationState, ConversationState>> = {
  APPOINTMENT_ACTION: 'MY_APPOINTMENTS',
  BOOK_CONFIRM: 'BOOK_SLOT',
  BOOK_DATE: 'BOOK_DOCTOR',
  BOOK_DOCTOR: 'BOOK_SERVICE',
  BOOK_SESSION: 'BOOK_DATE',
  BOOK_SLOT: 'BOOK_DATE',
  CANCEL_CONFIRM: 'APPOINTMENT_ACTION',
  RESCHEDULE_CONFIRM: 'RESCHEDULE_SLOT',
  RESCHEDULE_DATE: 'APPOINTMENT_ACTION',
  RESCHEDULE_SLOT: 'RESCHEDULE_DATE',
};

@Injectable()
export class ConversationStateMachine {
  constructor(
    @Inject(InteractionPayloadCodec)
    private readonly payloadCodec: InteractionPayloadCodec,
  ) {}

  transition(input: StateMachineInput): StateMachineResult {
    const normalized = normalizeText(input.content);
    const action = interactionAction(input, this.payloadCodec);
    if (isHandoff(normalized) || action === 'menu:handoff') {
      return this.result('HANDOFF', input, true, true);
    }
    if (isReset(normalized) || action === 'menu:root') {
      return this.result('ROOT_MENU', input, false, true);
    }
    if (normalized === 'cancel') {
      return this.result('ROOT_MENU', input, false, true);
    }

    const state = input.expired ? 'IDLE' : input.state;
    const context = input.expired
      ? createConversationContext(input.now)
      : input.context;
    if (normalized === 'back') {
      const backState =
        state === 'BOOK_CONFIRM' && context.bookingDraft.queueSessionId !== null
          ? 'BOOK_SESSION'
          : (backStates[state] ?? 'ROOT_MENU');
      return this.result(backState, {
        ...input,
        context,
      });
    }
    if (state === 'IDLE') {
      return this.result('ROOT_MENU', { ...input, context }, false, true);
    }
    if (state === 'ROOT_MENU') {
      const next =
        (action === null ? undefined : menuActions[action]) ??
        (normalized === null ? undefined : textActions[normalized]);
      if (next !== undefined) return this.result(next, { ...input, context });
    }
    return this.result(state, { ...input, context });
  }

  private result(
    state: ConversationState,
    input: StateMachineInput,
    requestHandoff = false,
    reset = false,
  ): StateMachineResult {
    const context = reset
      ? createConversationContext(input.now)
      : structuredClone(input.context);
    context.stateUpdatedAt = input.now.toISOString();
    if (state === 'ROOT_MENU') context.lastMenuAt = input.now.toISOString();
    return { context, requestHandoff, state };
  }
}

function normalizeText(content: ProviderInboundContent): string | null {
  if (content.type !== 'TEXT') return null;
  return content.text.trim().toLocaleLowerCase('en-US').replace(/\s+/g, ' ');
}

function interactionAction(
  input: StateMachineInput,
  codec: InteractionPayloadCodec,
): string | null {
  if (
    input.content.type !== 'BUTTON_REPLY' &&
    input.content.type !== 'LIST_REPLY'
  ) {
    return null;
  }
  if (input.content.id.startsWith('menu:')) return input.content.id;
  return (
    codec.decode(input.content.id, {
      clinicId: input.clinicId,
      conversationId: input.conversationId,
      now: input.now,
    })?.action ?? null
  );
}

function isReset(value: string | null): boolean {
  return (
    value === 'menu' || value === 'hi' || value === 'hello' || value === 'start'
  );
}

function isHandoff(value: string | null): boolean {
  return value === 'reception' || value === 'human' || value === 'agent';
}
