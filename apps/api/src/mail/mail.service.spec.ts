import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';

import type { MailProvider, SendMailInput } from './mail-provider.js';
import { MailService } from './mail.service.js';

class CapturingProvider implements MailProvider {
  sent: SendMailInput | undefined;

  send(input: SendMailInput): Promise<void> {
    this.sent = input;
    return Promise.resolve();
  }
}

describe('MailService', () => {
  it('places password reset secrets in the Admin URL fragment', async () => {
    const provider = new CapturingProvider();
    const service = new MailService(
      provider,
      new ConfigService({ ADMIN_BASE_URL: 'https://admin.example.test/' }),
    );

    await service.sendPasswordReset({
      email: 'owner@example.test',
      idempotencyKey: 'password-reset-record-id',
      name: 'Owner <Name>',
      token: 'secret/value',
    });

    expect(provider.sent).toMatchObject({
      idempotencyKey: 'password-reset-record-id',
      subject: 'Reset your clinic owner password',
      to: 'owner@example.test',
    });
    expect(provider.sent?.text).toContain(
      'https://admin.example.test/#reset-password=secret%2Fvalue',
    );
    expect(provider.sent?.html).toContain('Owner &lt;Name&gt;');
    expect(provider.sent?.html).not.toContain('Owner <Name>');
  });
});
