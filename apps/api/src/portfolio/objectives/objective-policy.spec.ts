import { describe, expect, it } from 'vitest';
import { decideObjective } from './objective-policy.js';

const source = new Date('2026-11-24T12:00:00Z');
const active = {
  id: 'a',
  status: 'NEW',
  revision: 2,
  updatedAt: new Date(source.getTime() - 1),
};
const second = { ...active, id: 'b', status: 'FOLLOW_UP' };
describe('P2 objective selection', () => {
  it('clarifies ambiguity instead of selecting the most recent project', () => {
    expect(
      decideObjective([active, second], { kind: 'AMBIGUOUS' }, source),
    ).toEqual({ kind: 'CLARIFY' });
  });
  it('allows a distinct explicit new project without replacing existing cases', () => {
    expect(
      decideObjective([active, second], { kind: 'EXPLICIT_NEW' }, source),
    ).toEqual({ kind: 'CREATE' });
  });
  it('requires a known active case and its exact revision', () => {
    expect(
      decideObjective(
        [active, second],
        { kind: 'EXPLICIT_EXISTING', id: 'a', revision: 2 },
        source,
      ),
    ).toEqual({ kind: 'LINK', id: 'a' });
    expect(
      decideObjective(
        [active],
        { kind: 'EXPLICIT_EXISTING', id: 'foreign', revision: 2 },
        source,
      ),
    ).toEqual({ kind: 'STALE_OR_CLOSED' });
    expect(
      decideObjective(
        [active],
        { kind: 'EXPLICIT_EXISTING', id: 'a', revision: 1 },
        source,
      ),
    ).toEqual({ kind: 'STALE_OR_CLOSED' });
  });
  it('never silently reopens a closed case or creates a replacement from old analysis', () => {
    const closed = {
      ...active,
      status: 'WON',
      updatedAt: new Date(source.getTime() + 1),
    };
    expect(
      decideObjective(
        [closed],
        { kind: 'EXPLICIT_EXISTING', id: 'a', revision: 2 },
        source,
      ),
    ).toEqual({ kind: 'STALE_OR_CLOSED' });
    expect(decideObjective([closed], { kind: 'EXPLICIT_NEW' }, source)).toEqual(
      { kind: 'STALE_OR_CLOSED' },
    );
    expect(
      decideObjective(
        [closed],
        { kind: 'EXPLICIT_NEW' },
        new Date(source.getTime() + 2),
      ),
    ).toEqual({ kind: 'CREATE' });
  });
  it('rejects duplicate candidate IDs and invalid source clocks', () => {
    expect(() =>
      decideObjective([active, active], { kind: 'AMBIGUOUS' }, source),
    ).toThrow('OBJECTIVE_DUPLICATE_CANDIDATE');
    expect(() =>
      decideObjective([], { kind: 'EXPLICIT_NEW' }, new Date(NaN)),
    ).toThrow('OBJECTIVE_SOURCE_TIME_INVALID');
  });
});
