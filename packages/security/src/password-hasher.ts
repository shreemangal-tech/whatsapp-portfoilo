import { randomBytes } from 'node:crypto';

import { argon2id, argon2Verify } from 'hash-wasm';

const ARGON2_MEMORY_COST_KIB = 19_456;
const ARGON2_PARALLELISM = 1;
const ARGON2_TIME_COST = 2;
const ARGON2_HASH_LENGTH_BYTES = 32;
const ARGON2_SALT_LENGTH_BYTES = 16;

export class Argon2PasswordHasher {
  hash(password: string): Promise<string> {
    return argon2id({
      password,
      salt: randomBytes(ARGON2_SALT_LENGTH_BYTES),
      memorySize: ARGON2_MEMORY_COST_KIB,
      parallelism: ARGON2_PARALLELISM,
      iterations: ARGON2_TIME_COST,
      hashLength: ARGON2_HASH_LENGTH_BYTES,
      outputType: 'encoded',
    });
  }

  verify(passwordHash: string, password: string): Promise<boolean> {
    return argon2Verify({ hash: passwordHash, password });
  }

  async verifySafely(passwordHash: string, password: string): Promise<boolean> {
    try {
      return await this.verify(passwordHash, password);
    } catch {
      return false;
    }
  }
}
