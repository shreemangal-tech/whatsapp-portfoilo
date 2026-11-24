import { describe, expect, it } from 'vitest';
import {
  resolveVerifiedIdentity,
  canStageVerifiedRotation,
  type ScopedAlias,
} from './identity-policy.js';
import {
  humanControlState,
  permitsAutomatedOperation,
} from './human-control-policy.js';

const phone: ScopedAlias = {
  clinicId: 'tenant',
  providerScope: 'scope',
  contactId: 'a',
  kind: 'PHONE',
  value: '+919999999999',
  state: 'CURRENT',
};
const stable: ScopedAlias = { ...phone, kind: 'BSUID', value: 'opaque-A' };
const identity = (
  identifiers: { kind: 'PHONE' | 'BSUID'; value: string }[],
) => ({ clinicId: 'tenant', providerScope: 'scope', identifiers });

describe('P2 provider-neutral identity safety', () => {
  it('retains phone compatibility and resolves stable identifiers in verified scope', () => {
    expect(resolveVerifiedIdentity(identity([phone]), [phone, stable])).toEqual(
      { kind: 'MATCH', contactId: 'a' },
    );
    expect(
      resolveVerifiedIdentity(identity([stable]), [phone, stable]),
    ).toEqual({ kind: 'MATCH', contactId: 'a' });
    expect(
      resolveVerifiedIdentity(identity([stable]), [
        { ...stable, providerScope: 'foreign' },
      ]),
    ).toEqual({ kind: 'UNLINKED' });
  });
  it('does not merge recycled phone or conflicting provider IDs', () => {
    expect(
      resolveVerifiedIdentity(identity([phone, { ...stable, value: 'new' }]), [
        phone,
        stable,
      ]),
    ).toMatchObject({ kind: 'REVIEW' });
    expect(
      resolveVerifiedIdentity(identity([phone, stable]), [
        phone,
        { ...stable, contactId: 'b' },
      ]),
    ).toMatchObject({ kind: 'REVIEW' });
    expect(
      resolveVerifiedIdentity(identity([stable]), [
        { ...stable, state: 'RETIRED' },
      ]),
    ).toMatchObject({ kind: 'REVIEW' });
  });
  it('requires verified rotation and never automatically reuses an old alias', () => {
    const next = { ...stable, value: 'opaque-B' };
    expect(canStageVerifiedRotation(stable, next, true, [stable])).toBe(true);
    expect(canStageVerifiedRotation(stable, next, false, [stable])).toBe(false);
    expect(
      canStageVerifiedRotation(stable, next, true, [
        stable,
        { ...next, state: 'RETIRED' },
      ]),
    ).toBe(false);
    expect(
      canStageVerifiedRotation(stable, { ...next, contactId: 'b' }, true, [
        stable,
      ]),
    ).toBe(false);
  });
});

describe('P2 manual control policy', () => {
  it('preserves existing state semantics and defaults ambiguous human modes to active', () => {
    expect(
      humanControlState({
        mode: 'BOT',
        handoffRequestedAt: null,
        takenOverAt: null,
      }),
    ).toBe('BOT');
    expect(
      humanControlState({
        mode: 'HUMAN',
        handoffRequestedAt: new Date(),
        takenOverAt: null,
      }),
    ).toBe('HUMAN_PENDING');
    expect(
      humanControlState({
        mode: 'HUMAN',
        handoffRequestedAt: null,
        takenOverAt: null,
      }),
    ).toBe('HUMAN_ACTIVE');
    expect(
      humanControlState({
        mode: 'HUMAN',
        handoffRequestedAt: new Date(),
        takenOverAt: new Date(),
      }),
    ).toBe('HUMAN_ACTIVE');
  });
  it('allows only explicitly enabled self-service pending and nothing automated when active', () => {
    for (const operation of [
      'REPLY',
      'TYPING',
      'READ_RECEIPT',
      'SELF_SERVICE',
    ] as const) {
      expect(permitsAutomatedOperation('BOT', operation, false)).toBe(true);
      expect(permitsAutomatedOperation('HUMAN_ACTIVE', operation, true)).toBe(
        false,
      );
      expect(permitsAutomatedOperation('HUMAN_PENDING', operation, false)).toBe(
        false,
      );
      expect(permitsAutomatedOperation('HUMAN_PENDING', operation, true)).toBe(
        operation === 'SELF_SERVICE',
      );
    }
  });
});
