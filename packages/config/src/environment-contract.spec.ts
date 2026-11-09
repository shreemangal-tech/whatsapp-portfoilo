import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const repositoryRoot = fileURLToPath(new URL('../../..', import.meta.url));

function read(relativePath: string): string {
  return readFileSync(`${repositoryRoot}/${relativePath}`, 'utf8');
}

function environmentNames(contents: string): Set<string> {
  return new Set(
    contents
      .split(/\r?\n/u)
      .map((line) => /^([A-Z][A-Z0-9_]*)=/u.exec(line)?.[1])
      .filter((name): name is string => name !== undefined),
  );
}

describe('repository environment contracts', () => {
  it('documents every role-required runtime variable', () => {
    const names = environmentNames(read('.env.example'));
    for (const name of [
      'ADMIN_BASE_URL',
      'AUTH_SECRET',
      'DATABASE_URL',
      'MAIL_API_KEY',
      'MAIL_FROM',
      'MAIL_PROVIDER',
      'NEXT_PUBLIC_API_BASE_URL',
      'REDIS_URL',
      'TOKEN_ENCRYPTION_KEY',
    ]) {
      expect(names.has(name), `${name} is missing`).toBe(true);
    }
  });

  it('keeps the WhatsApp timeout in examples and production composition', () => {
    expect(read('.env.example')).toContain('WHATSAPP_REQUEST_TIMEOUT_MS=10000');
    expect(read('infra/deployment/.env.production.example')).toMatch(
      /^WHATSAPP_REQUEST_TIMEOUT_MS=30000$/mu,
    );
    expect(read('infra/deployment/compose.production.yaml')).toContain(
      'WHATSAPP_REQUEST_TIMEOUT_MS: ${WHATSAPP_REQUEST_TIMEOUT_MS:-30000}',
    );
  });

  it('keeps local infrastructure aligned with the documented database and Redis ports', () => {
    const compose = read('infra/docker/compose.yaml');
    expect(compose).toContain("'${POSTGRES_PORT:-5432}:5432'");
    expect(compose).toContain("'${REDIS_PORT:-6379}:6379'");
  });
});
