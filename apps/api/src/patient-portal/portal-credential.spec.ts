import { describe, expect, it } from 'vitest';

import { portalTokenSchema } from '@clinic/contracts';

import {
  createPortalCredential,
  hashPortalCredential,
} from './portal-credential.js';

describe('portal credentials', () => {
  it('generates unique canonical 256-bit credentials', () => {
    const credentials = new Set(
      Array.from({ length: 64 }, () => createPortalCredential()),
    );

    expect(credentials.size).toBe(64);
    for (const credential of credentials) {
      expect(portalTokenSchema.safeParse(credential).success).toBe(true);
      expect(Buffer.from(credential, 'base64url')).toHaveLength(32);
    }
  });

  it('uses a deterministic lowercase SHA-256 digest for storage', () => {
    const credential = createPortalCredential();
    const digest = hashPortalCredential(credential);

    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).toBe(hashPortalCredential(credential));
    expect(digest).not.toContain(credential);
  });
});
