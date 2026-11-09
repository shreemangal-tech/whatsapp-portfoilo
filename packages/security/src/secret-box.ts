import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** Authenticated encryption bound to a durable record ID; never log inputs. */
export class SecretBox {
  private readonly key: Buffer;
  constructor(keyHex: string) {
    if (!/^[a-fA-F0-9]{64}$/.test(keyHex))
      throw new Error('ENCRYPTION_KEY_INVALID');
    this.key = Buffer.from(keyHex, 'hex');
  }
  seal(value: string, recordId: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(recordId));
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return [
      'v1',
      iv.toString('base64url'),
      cipher.getAuthTag().toString('base64url'),
      data.toString('base64url'),
    ].join('.');
  }
  open(envelope: string, recordId: string): string {
    try {
      const parts = envelope.split('.');
      if (parts.length !== 4 || parts[0] !== 'v1') throw new Error();
      const iv = Buffer.from(parts[1] ?? '', 'base64url');
      const tag = Buffer.from(parts[2] ?? '', 'base64url');
      if (iv.length !== 12 || tag.length !== 16) throw new Error();
      const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
      decipher.setAAD(Buffer.from(recordId));
      decipher.setAuthTag(tag);
      return Buffer.concat([
        decipher.update(Buffer.from(parts[3] ?? '', 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new Error('ENCRYPTED_RECORD_INVALID');
    }
  }
}
