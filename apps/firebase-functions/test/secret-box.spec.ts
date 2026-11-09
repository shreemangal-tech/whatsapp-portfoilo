import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SecretBox } from '@clinic/security';

describe('Authenticated account-email encryption', () => {
  it('preserves payload and rejects a different record, key or modified ciphertext', () => {
    const box = new SecretBox(randomBytes(32).toString('hex'));
    const payload = 'Account link secret with unicode: नमस्ते';
    const envelope = box.seal(payload, 'record-one');
    expect(box.open(envelope, 'record-one')).toBe(payload);
    expect(() => box.open(envelope, 'record-two')).toThrow(
      'ENCRYPTED_RECORD_INVALID',
    );
    expect(() =>
      new SecretBox(randomBytes(32).toString('hex')).open(
        envelope,
        'record-one',
      ),
    ).toThrow('ENCRYPTED_RECORD_INVALID');
    const parts = envelope.split('.');
    const encrypted = Buffer.from(parts[3] ?? '', 'base64url');
    const first = encrypted[0];
    if (first === undefined) throw new Error('Missing encrypted fixture');
    encrypted[0] = first ^ 1;
    parts[3] = encrypted.toString('base64url');
    expect(() => box.open(parts.join('.'), 'record-one')).toThrow(
      'ENCRYPTED_RECORD_INVALID',
    );
  });
  it('requires an explicit 256-bit key and randomized authenticated envelopes', () => {
    expect(() => new SecretBox('')).toThrow('ENCRYPTION_KEY_INVALID');
    const box = new SecretBox(randomBytes(32).toString('hex'));
    expect(box.seal('same', 'same')).not.toBe(box.seal('same', 'same'));
  });
});
