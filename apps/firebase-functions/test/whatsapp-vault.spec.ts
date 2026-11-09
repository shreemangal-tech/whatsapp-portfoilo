import { describe, expect, it } from 'vitest';
import {
  firebaseWhatsAppVault,
  WhatsAppCredentialVault,
} from '../src/whatsapp/credential-vault.js';

const credentials = {
  accessToken: 'synthetic-access-token',
  verifyToken: 'synthetic-verify-token',
  registrationPin: '123456',
};
describe('native WhatsApp credential vault', () => {
  it('authenticates tenant, connection and field while using randomized envelopes', () => {
    const vault = new WhatsAppCredentialVault(1, 'a'.repeat(64));
    const one = vault.seal('clinic-a', 'connection-a', credentials);
    const two = vault.seal('clinic-a', 'connection-a', credentials);
    expect(one.accessTokenCiphertext).not.toBe(two.accessTokenCiphertext);
    expect(vault.open('clinic-a', 'connection-a', one)).toEqual(credentials);
    expect(JSON.stringify(one)).not.toContain(credentials.accessToken);
    expect(() => vault.open('clinic-b', 'connection-a', one)).toThrow();
    expect(() => vault.open('clinic-a', 'connection-b', one)).toThrow();
    expect(() =>
      vault.open('clinic-a', 'connection-a', {
        ...one,
        accessTokenCiphertext: one.verifyTokenCiphertext,
      }),
    ).toThrow();
  });
  it('reads old versions and reseals every field with the current key', () => {
    const old = new WhatsAppCredentialVault(1, 'a'.repeat(64)).seal(
      'c',
      'id',
      credentials,
    );
    const vault = new WhatsAppCredentialVault(2, 'b'.repeat(64), {
      '1': 'a'.repeat(64),
    });
    const current = vault.seal('c', 'id', vault.open('c', 'id', old));
    expect(current.tokenKeyVersion).toBe(2);
    expect(vault.open('c', 'id', current)).toEqual(credentials);
    expect(() =>
      new WhatsAppCredentialVault(2, 'b'.repeat(64)).open('c', 'id', old),
    ).toThrow('WHATSAPP_ENCRYPTION_KEY_UNAVAILABLE');
    expect(() =>
      new WhatsAppCredentialVault(1, 'a'.repeat(64)).open('c', 'id', current),
    ).toThrow();
  });
  it('rejects malformed/conflicting/noncanonical key versions without echoing keys', () => {
    for (const previous of [
      { '1': 'b'.repeat(64) },
      { '01': 'a'.repeat(64) },
      { '0': 'a'.repeat(64) },
      { '2': 'invalid-private-key' },
    ])
      expect(
        () => new WhatsAppCredentialVault(1, 'a'.repeat(64), previous),
      ).toThrow('WHATSAPP_ENCRYPTION_CONFIGURATION_INVALID');
    expect(() => new WhatsAppCredentialVault(0, 'a'.repeat(64))).toThrow();
  });
  it('allows absent configuration but rejects partial/invalid configuration', () => {
    expect(firebaseWhatsAppVault({})).toBeNull();
    for (const env of [
      { FIREBASE_WHATSAPP_ENCRYPTION_KEY_VERSION: '2' },
      { FIREBASE_WHATSAPP_ENCRYPTION_KEY: 'private-invalid-key' },
      {
        FIREBASE_WHATSAPP_ENCRYPTION_KEY: 'a'.repeat(64),
        FIREBASE_WHATSAPP_ENCRYPTION_KEYS_JSON: '[]',
      },
      {
        FIREBASE_WHATSAPP_ENCRYPTION_KEY: 'a'.repeat(64),
        FIREBASE_WHATSAPP_ENCRYPTION_KEYS_JSON: '{"2":5}',
      },
      {
        FIREBASE_WHATSAPP_ENCRYPTION_KEY: 'a'.repeat(64),
        FIREBASE_WHATSAPP_ENCRYPTION_KEYS_JSON: '{',
      },
    ])
      expect(() => firebaseWhatsAppVault(env)).toThrow(
        'WHATSAPP_ENCRYPTION_CONFIGURATION_INVALID',
      );
  });
  it('retains null registration material without creating fabricated credentials', () => {
    const vault = firebaseWhatsAppVault({
      FIREBASE_WHATSAPP_ENCRYPTION_KEY: 'a'.repeat(64),
    });
    expect(vault).not.toBeNull();
    if (!vault) throw new Error('Expected configured vault');
    const sealed = vault.seal('c', 'id', {
      ...credentials,
      registrationPin: null,
    });
    expect(sealed.registrationPinCiphertext).toBeNull();
    expect(vault.open('c', 'id', sealed).registrationPin).toBeNull();
  });
});
