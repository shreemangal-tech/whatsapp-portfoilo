import { randomBytes } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { firebaseWorkflowGrants } from '../src/whatsapp/workflow-config.js';
describe('workflow signing configuration', () => {
  it('allows receive-only configuration and requires a key for a live provider', () => {
    expect(firebaseWorkflowGrants({}, false)).toBeNull();
    expect(() => firebaseWorkflowGrants({}, true)).toThrow(
      'WORKFLOW_SIGNING_KEY_REQUIRED',
    );
    expect(
      firebaseWorkflowGrants(
        { FIREBASE_WORKFLOW_SIGNING_KEY: randomBytes(32).toString('hex') },
        true,
      ),
    ).not.toBeNull();
  });
  it.each(['', 'synthetic', 'g'.repeat(64), 'a'.repeat(63), 'a'.repeat(66)])(
    'rejects malformed key material without echoing it',
    (value) => {
      expect(() =>
        firebaseWorkflowGrants({ FIREBASE_WORKFLOW_SIGNING_KEY: value }, false),
      ).toThrow('WORKFLOW_SIGNING_KEY_INVALID');
    },
  );
});
