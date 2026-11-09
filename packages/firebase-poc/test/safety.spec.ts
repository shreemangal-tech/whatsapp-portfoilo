import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assertEmulatorEnvironment } from '../src/emulator.js';
import { key } from '../src/shared.js';
import { taskHorizonMs, withinTaskHorizon } from '../src/tasks.js';
import { verifySignature } from '../src/webhooks.js';

describe('isolated spike safety', () => {
  it('refuses missing emulators, remote hosts and real projects', () => {
    expect(() => {
      assertEmulatorEnvironment({});
    }).toThrow('POC_EMULATOR_REQUIRED');
    expect(() => {
      assertEmulatorEnvironment({ FIRESTORE_EMULATOR_HOST: 'remote:8180' });
    }).toThrow();
    expect(() => {
      assertEmulatorEnvironment({
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8180',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9199',
        GCLOUD_PROJECT: 'real-project',
      });
    }).toThrow('POC_PROJECT_REJECTED');
  });
  it('canonical key does not confuse delimiter-containing identifiers', () => {
    expect(key(['a:b', 'c'])).not.toBe(key(['a', 'b:c']));
  });
  it('HMAC validates exact bytes and rejects missing, malformed, mutated and oversized bodies', () => {
    const secret = 'synthetic-test-secret-only';
    const raw = Buffer.from('{"message":"test"}');
    const signature = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
    expect(verifySignature(raw, signature, secret)).toBe(true);
    for (const sig of [undefined, 'sha256=bad', `sha256=${'0'.repeat(64)}`])
      expect(verifySignature(raw, sig, secret)).toBe(false);
    expect(
      verifySignature(
        Buffer.concat([raw, Buffer.from(' ')]),
        signature,
        secret,
      ),
    ).toBe(false);
    expect(
      verifySignature(Buffer.alloc(256 * 1024 + 1), signature, secret),
    ).toBe(false);
  });
  it('keeps >30-day reminders in durable ledger until the task horizon opens', () => {
    expect(withinTaskHorizon(taskHorizonMs, 0)).toBe(true);
    expect(withinTaskHorizon(taskHorizonMs + 1, 0)).toBe(false);
    expect(withinTaskHorizon(taskHorizonMs + 1, 1)).toBe(true);
  });
});
