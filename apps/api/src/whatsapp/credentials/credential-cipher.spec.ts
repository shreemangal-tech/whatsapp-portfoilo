import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';

import { CredentialCipher } from './credential-cipher.js';

const encryptionKey = Buffer.alloc(32, 7).toString('base64url');

function cipher(values: Record<string, string> = {}): CredentialCipher {
  return new CredentialCipher(
    new ConfigService({
      TOKEN_ENCRYPTION_KEY: encryptionKey,
      TOKEN_ENCRYPTION_KEY_VERSION: '3',
      ...values,
    }),
  );
}

describe('CredentialCipher', () => {
  it.each(['', '   '])(
    'handles blank optional rotation settings: %j',
    (blank) => {
      const service = cipher({
        TOKEN_ENCRYPTION_KEY_VERSION: blank,
        TOKEN_ENCRYPTION_KEYS_JSON: blank,
      });
      const value = service.encrypt('provider-token-with-enough-entropy');
      expect(value.keyVersion).toBe(1);
      expect(service.decrypt(value.ciphertext, 1)).toBe(
        'provider-token-with-enough-entropy',
      );
    },
  );

  it('rejects ambiguous version aliases even with identical key material', () => {
    expect(() =>
      cipher({
        TOKEN_ENCRYPTION_KEYS_JSON: JSON.stringify({ '03': encryptionKey }),
      }),
    ).toThrow('invalid key');
  });

  it('encrypts with authenticated random nonces and decrypts by key version', () => {
    const service = cipher();
    const first = service.encrypt('provider-token-with-enough-entropy');
    const second = service.encrypt('provider-token-with-enough-entropy');

    expect(first.keyVersion).toBe(3);
    expect(first.ciphertext).not.toContain('provider-token');
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(service.decrypt(first.ciphertext, 3)).toBe(
      'provider-token-with-enough-entropy',
    );
  });

  it('encrypts a six-digit phone registration PIN without retaining plaintext', () => {
    const service = cipher();
    const encrypted = service.encrypt('042731');

    expect(encrypted.ciphertext).not.toContain('042731');
    expect(service.decrypt(encrypted.ciphertext, encrypted.keyVersion)).toBe(
      '042731',
    );
  });

  it('rejects tampering and unavailable key versions without exposing plaintext', () => {
    const service = cipher();
    const encrypted = service.encrypt('provider-token-with-enough-entropy');
    const parts = encrypted.ciphertext.split('.');
    const encryptedBytes = Buffer.from(parts[3] ?? '', 'base64url');
    encryptedBytes[0] = (encryptedBytes[0] ?? 0) ^ 1;
    parts[3] = encryptedBytes.toString('base64url');
    const tampered = parts.join('.');

    expect(() => service.decrypt(tampered, 3)).toThrow('cannot be decrypted');
    expect(() => service.decrypt(encrypted.ciphertext, 2)).toThrow(
      'unavailable key version',
    );
  });

  it('creates deterministic lookup hashes and constant-time equality results', () => {
    const service = cipher();
    expect(service.hashLookup('verify-token')).toBe(
      service.hashLookup('verify-token'),
    );
    expect(service.hashLookup('verify-token')).not.toBe(
      service.hashLookup('another-token'),
    );
    expect(service.matches('verify-token', 'verify-token')).toBe(true);
    expect(service.matches('verify-token', 'wrong-token')).toBe(false);
  });

  it('decrypts a previous key version during rotation', () => {
    const previousKey = Buffer.alloc(32, 11).toString('base64url');
    const previousCipher = cipher({
      TOKEN_ENCRYPTION_KEY: previousKey,
      TOKEN_ENCRYPTION_KEY_VERSION: '2',
    });
    const encrypted = previousCipher.encrypt(
      'provider-token-with-enough-entropy',
    );
    const rotating = cipher({
      TOKEN_ENCRYPTION_KEYS_JSON: JSON.stringify({ 2: previousKey }),
    });

    expect(rotating.currentKeyVersion()).toBe(3);
    expect(rotating.decrypt(encrypted.ciphertext, 2)).toBe(
      'provider-token-with-enough-entropy',
    );
  });

  it('accepts an identical active key repeated by legacy rotation configuration', () => {
    const service = cipher({
      TOKEN_ENCRYPTION_KEYS_JSON: JSON.stringify({ 3: encryptionKey }),
    });
    const encrypted = service.encrypt('provider-token-with-enough-entropy');
    expect(service.decrypt(encrypted.ciphertext, 3)).toBe(
      'provider-token-with-enough-entropy',
    );
  });

  it('rejects attempts to replace the active key using the previous-key map', () => {
    expect(() =>
      cipher({
        TOKEN_ENCRYPTION_KEYS_JSON: JSON.stringify({
          3: Buffer.alloc(32, 99).toString('base64url'),
        }),
      }),
    ).toThrow('duplicate key version');
  });

  it('fails closed when the encryption key is missing or malformed', () => {
    const missing = new CredentialCipher(new ConfigService({}));
    expect(() => missing.encrypt('provider-token-with-enough-entropy')).toThrow(
      'TOKEN_ENCRYPTION_KEY is required',
    );
    expect(
      () =>
        new CredentialCipher(
          new ConfigService({ TOKEN_ENCRYPTION_KEY: 'too-short' }),
        ),
    ).toThrow('base64url-encoded 32-byte key');
  });
});
