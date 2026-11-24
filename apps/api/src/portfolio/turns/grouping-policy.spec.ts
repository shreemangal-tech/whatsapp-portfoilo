import { describe, expect, it } from 'vitest';
import { selectReadyInputGroup } from './grouping-policy.js';

const start = Date.parse('2026-11-24T10:00:00Z');
const message = (id: string, offset: number) => ({
  id,
  receivedAt: new Date(start + offset),
});
const policy = { quietMs: 1000, maxWaitMs: 3000, maxMessages: 4 };
const now = (offset: number) => new Date(start + offset);

describe('P1 bounded input grouping', () => {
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
