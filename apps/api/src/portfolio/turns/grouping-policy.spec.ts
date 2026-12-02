import { describe, expect, it } from 'vitest';
import {
  resolveTurnGroupPolicy,
  selectReadyInputGroup,
  TurnGroupInputError,
} from './grouping-policy.js';

const start = Date.parse('2026-11-24T10:00:00Z');
const message = (id: string, offset: number) => ({
  id,
  receivedAt: new Date(start + offset),
});
const policy = { quietMs: 1000, maxWaitMs: 3000, maxMessages: 4 };
const now = (offset: number) => new Date(start + offset);

describe('P1 bounded input grouping', () => {
  it.each([
    { input: [message('', 0)], reason: 'INVALID_ID' },
    {
      input: [message('private-source', 0), message('private-source', 1)],
      reason: 'DUPLICATE_ID',
    },
    {
      input: [{ id: 'private-source', receivedAt: new Date(NaN) }],
      reason: 'INVALID_RECEIVED_AT',
    },
    { input: [message('private-source', 11)], reason: 'RECEIVED_AFTER_CLOCK' },
  ])(
    'diagnoses $reason without exposing source identifiers',
    ({ input, reason }) => {
      try {
        selectReadyInputGroup(input, policy, now(10));
        throw new Error('Expected strict input rejection');
      } catch (error) {
        expect(error).toBeInstanceOf(TurnGroupInputError);
        if (!(error instanceof TurnGroupInputError)) throw error;
        expect(error.message).toBe('TURN_GROUP_INPUT_INVALID');
        expect(error.diagnostic).toMatchObject({
          reason,
          observedAt: now(10).toISOString(),
        });
        expect(JSON.stringify(error.diagnostic)).not.toContain(
          'private-source',
        );
        if (reason === 'RECEIVED_AFTER_CLOCK')
          expect(error.diagnostic.aheadByMs).toBe(1);
      }
    },
  );
  it('groups a three-bubble burst across two seconds', () => {
    expect(
      selectReadyInputGroup(
        [message('a', 0), message('b', 1000), message('c', 2000)],
        resolveTurnGroupPolicy({}),
        now(5000),
      ),
    ).toEqual({
      status: 'READY',
      messageIds: ['a', 'b', 'c'],
      remainingMessageIds: [],
    });
  });
  it('combines time and date fragments arriving 2.9 seconds apart', () => {
    const grouping = resolveTurnGroupPolicy({});
    const input = [message('5 pm', 0), message('Tommorow', 2900)];
    expect(selectReadyInputGroup(input, grouping, now(3000))).toEqual({
      status: 'WAIT',
      readyAt: now(5900),
    });
    expect(selectReadyInputGroup(input, grouping, now(5900))).toEqual({
      status: 'READY',
      messageIds: ['5 pm', 'Tommorow'],
      remainingMessageIds: [],
    });
  });
  it('keeps text actionable when a media message arrives in the same burst', () => {
    const input = [
      message('text-before', 0),
      { ...message('attachment', 100), inputKind: 'MEDIA' as const },
      message('text-after', 200),
    ];
    const grouping = resolveTurnGroupPolicy({});
    expect(selectReadyInputGroup(input, grouping, now(300))).toEqual({
      status: 'READY',
      messageIds: ['text-before'],
      remainingMessageIds: ['attachment', 'text-after'],
    });
    expect(selectReadyInputGroup(input.slice(1), grouping, now(300))).toEqual({
      status: 'READY',
      messageIds: ['attachment'],
      remainingMessageIds: ['text-after'],
    });
    expect(selectReadyInputGroup(input.slice(2), grouping, now(3200))).toEqual({
      status: 'READY',
      messageIds: ['text-after'],
      remainingMessageIds: [],
    });
  });
  it('validates configurable grouping windows', () => {
    expect(resolveTurnGroupPolicy({})).toEqual({
      quietMs: 3000,
      maxWaitMs: 10000,
      maxMessages: 15,
    });
    expect(
      resolveTurnGroupPolicy({
        PORTFOLIO_TURN_QUIET_MS: '4000',
        PORTFOLIO_TURN_MAX_WAIT_MS: '12000',
      }),
    ).toEqual({ quietMs: 4000, maxWaitMs: 12000, maxMessages: 15 });
    expect(() =>
      resolveTurnGroupPolicy({ PORTFOLIO_TURN_QUIET_MS: '-1' }),
    ).toThrow('TURN_GROUP_POLICY_INVALID');
    expect(() =>
      resolveTurnGroupPolicy({ PORTFOLIO_TURN_MAX_WAIT_MS: '2000' }),
    ).toThrow('TURN_GROUP_POLICY_INVALID');
  });
  it('waits for trailing bubbles without punctuation assumptions', () => {
    expect(
      selectReadyInputGroup(
        [message('a', 0), message('b', 500)],
        policy,
        now(800),
      ),
    ).toEqual({ status: 'WAIT', readyAt: now(1500) });
  });
  it('orders ties and closes the oldest group across a quiet gap', () => {
    expect(
      selectReadyInputGroup(
        [message('c', 2000), message('b', 0), message('a', 0)],
        policy,
        now(2100),
      ),
    ).toEqual({
      status: 'READY',
      messageIds: ['a', 'b'],
      remainingMessageIds: ['c'],
    });
  });
  it('bounds continuous chatter by maximum wait and retains later inputs', () => {
    const input = Array.from({ length: 8 }, (_, i) =>
      message(String(i), i * 500),
    );
    const decision = selectReadyInputGroup(
      input,
      { ...policy, maxMessages: 100 },
      now(3500),
    );
    expect(decision).toEqual({
      status: 'READY',
      messageIds: ['0', '1', '2', '3', '4', '5'],
      remainingMessageIds: ['6', '7'],
    });
  });
  it('closes at message capacity and does not drop the remainder', () => {
    const input = Array.from({ length: 7 }, (_, i) =>
      message(String(i), i * 100),
    );
    expect(selectReadyInputGroup(input, policy, now(600))).toEqual({
      status: 'READY',
      messageIds: ['0', '1', '2', '3'],
      remainingMessageIds: ['4', '5', '6'],
    });
  });
  it('rejects duplicates, future timestamps and invalid policy', () => {
    expect(() =>
      selectReadyInputGroup(
        [message('a', 0), message('a', 1)],
        policy,
        now(10),
      ),
    ).toThrow('TURN_GROUP_INPUT_INVALID');
    expect(() =>
      selectReadyInputGroup([message('a', 11)], policy, now(10)),
    ).toThrow('TURN_GROUP_INPUT_INVALID');
    expect(() =>
      selectReadyInputGroup([], { ...policy, maxMessages: 0 }, now(0)),
    ).toThrow('TURN_GROUP_POLICY_INVALID');
  });
});
