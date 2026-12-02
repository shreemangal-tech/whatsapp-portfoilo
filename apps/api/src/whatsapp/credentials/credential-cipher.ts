import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const ALGORITHM = 'aes-256-gcm';

export interface EncryptedCredential {
  ciphertext: string;
  keyVersion: number;
}

@Injectable()
export class CredentialCipher {
  private readonly keys = new Map<number, Buffer>();
  private readonly keyVersion: number;

  constructor(config: ConfigService) {
    const encodedKey = config.get<string>('TOKEN_ENCRYPTION_KEY')?.trim();
    const rawVersion = config
      .get<string>('TOKEN_ENCRYPTION_KEY_VERSION')
      ?.trim();
    this.keyVersion =
      rawVersion === undefined || rawVersion === '' ? 1 : Number(rawVersion);
    if (!Number.isSafeInteger(this.keyVersion) || this.keyVersion < 1) {
      throw new Error(
        'TOKEN_ENCRYPTION_KEY_VERSION must be a positive integer.',
      );
    }
    if (encodedKey) {
      this.keys.set(this.keyVersion, this.decodeKey(encodedKey));
    }
    const previous = config.get<string>('TOKEN_ENCRYPTION_KEYS_JSON')?.trim();
    if (previous !== undefined && previous !== '') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(previous);
      } catch {
        throw new Error('TOKEN_ENCRYPTION_KEYS_JSON must be valid JSON.');
      }
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        Array.isArray(parsed)
      ) {
        throw new Error(
          'TOKEN_ENCRYPTION_KEYS_JSON must be a key-version map.',
        );
      }
      for (const [version, value] of Object.entries(parsed)) {
        const numericVersion = Number(version);
        if (
          !Number.isSafeInteger(numericVersion) ||
          numericVersion < 1 ||
          String(numericVersion) !== version ||
          typeof value !== 'string'
        ) {
          throw new Error(
            'TOKEN_ENCRYPTION_KEYS_JSON contains an invalid key.',
          );
        }
        if (this.keys.has(numericVersion)) {
          const existing = this.keys.get(numericVersion);
          const candidate = this.decodeKey(value);
          if (
            numericVersion === this.keyVersion &&
            existing &&
            timingSafeEqual(existing, candidate)
          )
            continue;
          throw new Error(
            'TOKEN_ENCRYPTION_KEYS_JSON contains a duplicate key version.',
          );
        }
        this.keys.set(numericVersion, this.decodeKey(value));
      }
    }
  }

  encrypt(plaintext: string): EncryptedCredential {
    const key = this.requireKey();
    if (plaintext.length < 6 || plaintext.length > 4_096) {
      throw new Error('Provider secrets must contain 6 to 4096 characters.');
    }
    const initializationVector = randomBytes(12);
    const cipher = createCipheriv(ALGORITHM, key, initializationVector);
    const encrypted = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const authenticationTag = cipher.getAuthTag();
    return {
      ciphertext: [
        'aes256gcm',
        initializationVector.toString('base64url'),
        authenticationTag.toString('base64url'),
        encrypted.toString('base64url'),
      ].join('.'),
      keyVersion: this.keyVersion,
    };
  }

  decrypt(ciphertext: string, keyVersion: number): string {
    const key = this.keys.get(keyVersion);
    if (key === undefined) {
      throw new Error(
        'The provider credential uses an unavailable key version.',
      );
    }
    const [format, encodedIv, encodedTag, encodedCiphertext, ...extra] =
      ciphertext.split('.');
    if (
      format !== 'aes256gcm' ||
      encodedIv === undefined ||
      encodedTag === undefined ||
      encodedCiphertext === undefined ||
      extra.length > 0
    ) {
      throw new Error('The encrypted provider credential is malformed.');
    }
    const initializationVector = Buffer.from(encodedIv, 'base64url');
    const authenticationTag = Buffer.from(encodedTag, 'base64url');
    const encrypted = Buffer.from(encodedCiphertext, 'base64url');
    if (initializationVector.length !== 12 || authenticationTag.length !== 16) {
      throw new Error('The encrypted provider credential is malformed.');
    }
    try {
      const decipher = createDecipheriv(ALGORITHM, key, initializationVector);
      decipher.setAuthTag(authenticationTag);
      return Buffer.concat([
        decipher.update(encrypted),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new Error('The encrypted provider credential cannot be decrypted.');
    }
  }

  currentKeyVersion(): number {
    return this.keyVersion;
  }

  hashLookup(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
  }

  matches(value: string, expected: string): boolean {
    const actualBuffer = Buffer.from(value, 'utf8');
    const expectedBuffer = Buffer.from(expected, 'utf8');
    return (
      actualBuffer.length === expectedBuffer.length &&
      timingSafeEqual(actualBuffer, expectedBuffer)
    );
  }

  private decodeKey(value: string): Buffer {
    const key = Buffer.from(value, 'base64url');
    if (key.length !== 32) {
      throw new Error(
        'TOKEN_ENCRYPTION_KEY must be a base64url-encoded 32-byte key.',
      );
    }
    return key;
  }

  private requireKey(): Buffer {
    const key = this.keys.get(this.keyVersion);
    if (key === undefined) {
      throw new Error(
        'TOKEN_ENCRYPTION_KEY is required for provider credentials.',
      );
    }
    return key;
  }
}
