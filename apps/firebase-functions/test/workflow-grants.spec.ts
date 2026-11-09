import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createConversationContext } from '@clinic/contracts';
import {
  WorkflowGrants,
  type WorkflowState,
} from '../src/whatsapp/workflow-grants.js';

function fixture() {
  const grants = new WorkflowGrants(randomBytes(32));
  const now = new Date('2026-10-20T12:00:00.000Z');
  const action = grants.action('CONFIRM');
  const state: WorkflowState = {
    clinicId: randomUUID(),
    conversationId: randomUUID(),
    patientId: randomUUID(),
    automationEpoch: randomUUID(),
    menuRevision: randomUUID(),
    expiresAt: '2026-10-20T12:30:00.000Z',
    state: 'BOOK_CONFIRM',
    context: createConversationContext(now),
    actions: [action],
    lastProcessedInboundAt: null,
    selectedAppointmentVersion: null,
  };
  return { grants, now, state, action, token: grants.encode(state, action.id) };
}
describe('current workflow menu grants', () => {
  it('binds the selected appointment snapshot version', () => {
    const f = fixture();
    expect(
      f.grants.decode(
        { ...f.state, selectedAppointmentVersion: 'a'.repeat(64) },
        f.token,
        f.now,
      ),
    ).toBeNull();
  });
  it('encodes a compact current action and rejects expiry at the exact boundary', () => {
    const f = fixture();
    expect(f.token.length).toBeLessThanOrEqual(200);
    expect(f.grants.decode(f.state, f.token, f.now)).toEqual(f.action);
    expect(
      f.grants.decode(f.state, f.token, new Date(f.state.expiresAt)),
    ).toBeNull();
  });
  it.each([
    'clinicId',
    'conversationId',
    'patientId',
    'automationEpoch',
    'menuRevision',
  ] as const)('binds the %s', (field) => {
    const f = fixture();
    expect(
      f.grants.decode({ ...f.state, [field]: randomUUID() }, f.token, f.now),
    ).toBeNull();
  });
  it('binds draft/state/action data and rejects replacement or removed grants', () => {
    const f = fixture();
    const draft = structuredClone(f.state);
    draft.context.bookingDraft.quotedFeeMinor = 1;
    expect(f.grants.decode(draft, f.token, f.now)).toBeNull();
    expect(
      f.grants.decode({ ...f.state, state: 'ROOT_MENU' }, f.token, f.now),
    ).toBeNull();
    expect(
      f.grants.decode(
        { ...f.state, actions: [{ ...f.action, value: randomUUID() }] },
        f.token,
        f.now,
      ),
    ).toBeNull();
    expect(
      f.grants.decode({ ...f.state, actions: [] }, f.token, f.now),
    ).toBeNull();
  });
  it('rejects forgery, noncanonical encodings, a different key and unknown action encoding', () => {
    const f = fixture();
    for (const suffix of ['A', 'B', 'C', 'D']) {
      const token = f.token.slice(0, -1) + suffix;
      if (token !== f.token)
        expect(f.grants.decode(f.state, token, f.now)).toBeNull();
    }
    expect(
      new WorkflowGrants(randomBytes(32)).decode(f.state, f.token, f.now),
    ).toBeNull();
    expect(() => f.grants.encode(f.state, randomUUID())).toThrow(
      'WORKFLOW_ACTION_NOT_CURRENT',
    );
    expect(() => new WorkflowGrants(new Uint8Array(31))).toThrow(
      'WORKFLOW_SIGNING_KEY_TOO_SHORT',
    );
  });
});
