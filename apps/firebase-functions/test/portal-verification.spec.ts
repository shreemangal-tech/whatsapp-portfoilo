import { randomBytes, randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import {
  createPortalVerificationCode,
  portalVerificationDigest,
  matchesPortalVerificationDigest,
} from '@clinic/security';
import { firebasePortalVerificationConfig } from '../src/patient-portal/verification-records.js';
import { WhatsAppCredentialVault } from '../src/whatsapp/credential-vault.js';

describe('portal verification secrets', () => {
  it('generates six-digit codes and binds the HMAC to challenge and pepper', () => {
    const pepper = randomBytes(32),
      id = randomUUID(),
      code = createPortalVerificationCode();
    expect(code).toMatch(/^\d{6}$/);
    const hash = portalVerificationDigest(pepper, id, code);
    expect(
      matchesPortalVerificationDigest(
        hash,
        portalVerificationDigest(pepper, id, code),
      ),
    ).toBe(true);
    expect(
      matchesPortalVerificationDigest(
        hash,
        portalVerificationDigest(pepper, randomUUID(), code),
      ),
    ).toBe(false);
    expect(
      matchesPortalVerificationDigest(
        hash,
        portalVerificationDigest(randomBytes(32), id, code),
      ),
    ).toBe(false);
  });
  it('requires explicit complete canonical configuration', () => {
    expect(firebasePortalVerificationConfig({})).toBeNull();
    const env = {
      FIREBASE_PORTAL_OTP_PEPPER: randomBytes(32).toString('base64url'),
      FIREBASE_PORTAL_OTP_TEMPLATE_NAME: 'configured_verification',
      FIREBASE_PORTAL_OTP_TEMPLATE_LANGUAGE: 'en_US',
    };
    expect(firebasePortalVerificationConfig(env)?.templateName).toBe(
      'configured_verification',
    );
    expect(() =>
      firebasePortalVerificationConfig({
        ...env,
        FIREBASE_PORTAL_OTP_PEPPER: 'invalid',
      }),
    ).toThrow('PORTAL_VERIFICATION_CONFIGURATION_INVALID');
    expect(() =>
      firebasePortalVerificationConfig({
        FIREBASE_PORTAL_OTP_PEPPER: env.FIREBASE_PORTAL_OTP_PEPPER,
      }),
    ).toThrow('PORTAL_VERIFICATION_CONFIGURATION_INVALID');
  });
  it('binds encrypted codes to clinic, challenge and purpose and supports an explicit keyring', () => {
    const cid = randomUUID(),
      id = randomUUID(),
      one = new WhatsAppCredentialVault(1, 'a'.repeat(64)),
      two = new WhatsAppCredentialVault(2, 'b'.repeat(64), {
        '1': 'a'.repeat(64),
      });
    const sealed = one.sealPortalCode(cid, id, '123456');
    expect(sealed.encryptedCode).not.toBe('123456');
    expect(two.openPortalCode(cid, id, sealed)).toBe('123456');
    expect(() => two.openPortalCode(randomUUID(), id, sealed)).toThrow();
    expect(() => two.openPortalCode(cid, randomUUID(), sealed)).toThrow();
    expect(() =>
      new WhatsAppCredentialVault(2, 'b'.repeat(64)).openPortalCode(
        cid,
        id,
        sealed,
      ),
    ).toThrow();
    expect(() => one.sealPortalCode(cid, id, 'invalid')).toThrow(
      'PORTAL_CODE_INVALID',
    );
  });
});
