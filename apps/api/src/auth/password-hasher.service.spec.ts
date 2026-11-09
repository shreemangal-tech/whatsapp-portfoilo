import { describe, expect, it } from 'vitest';

import { PasswordHasher } from './password-hasher.service.js';

describe('PasswordHasher', () => {
  const hasher = new PasswordHasher();

  it('hashes with Argon2id and verifies only the original password', async () => {
    const encoded = await hasher.hash('correct horse battery staple');

    expect(encoded).toMatch(/^\$argon2id\$/);
    expect(encoded).toContain('$m=19456,t=2,p=1$');
    await expect(
      hasher.verify(encoded, 'correct horse battery staple'),
    ).resolves.toBe(true);
    await expect(hasher.verify(encoded, 'incorrect password')).resolves.toBe(
      false,
    );
  });

  it('uses a fresh salt for every password hash', async () => {
    const first = await hasher.hash('same password');
    const second = await hasher.hash('same password');

    expect(first).not.toBe(second);
    await expect(hasher.verify(first, 'same password')).resolves.toBe(true);
    await expect(hasher.verify(second, 'same password')).resolves.toBe(true);
  });

  it('verifies existing standard PHC-encoded Argon2id hashes', async () => {
    const existingHash =
      '$argon2id$v=19$m=4096,t=3,p=1$PcEZHj1maR/+ZQynyJHWZg$' +
      '2jEN4xcww7CYp1jakZB1rxbYsZ55XH2HgjYRtdZtubI';

    await expect(hasher.verify(existingHash, 'password')).resolves.toBe(true);
    await expect(hasher.verify(existingHash, 'wrong password')).resolves.toBe(
      false,
    );
  });

  it('treats malformed stored hashes as a failed verification', async () => {
    await expect(
      hasher.verifySafely('not-an-argon2-hash', 'password'),
    ).resolves.toBe(false);
  });
});
