import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MailDeliveryError } from './mail-provider.js';
import { ResendMailProvider } from './resend-mail.provider.js';

describe('ResendMailProvider', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends through the provider API with an idempotency key', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const provider = new ResendMailProvider(
      new ConfigService({
        MAIL_API_KEY: 'test-api-key',
        MAIL_FROM: 'Clinic <noreply@example.test>',
        MAIL_PROVIDER: 'resend',
      }),
    );

    await provider.send({
      html: '<p>Activate</p>',
      idempotencyKey: 'owner-activation-record-id',
      subject: 'Activate account',
      text: 'Activate',
      to: 'owner@example.test',
    });

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    const headers = new Headers(init?.headers);
    expect(url).toBe('https://api.resend.com/emails');
    expect(init?.method).toBe('POST');
    expect(headers.get('Authorization')).toBe('Bearer test-api-key');
    expect(headers.get('Idempotency-Key')).toBe('owner-activation-record-id');
  });

  it('fails closed when email is not configured', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
    const provider = new ResendMailProvider(
      new ConfigService({
        MAIL_API_KEY: '',
        MAIL_FROM: '   ',
        MAIL_PROVIDER: 'resend',
      }),
    );
    const error = await provider
      .send({
        html: '',
        idempotencyKey: 'id',
        subject: 'subject',
        text: 'text',
        to: 'owner@example.test',
      })
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: 'MAIL_PROVIDER_NOT_CONFIGURED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('classifies provider rate limits without retaining the response body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response('{"message":"sensitive provider detail"}', {
          status: 429,
        }),
      ),
    );
    const provider = new ResendMailProvider(
      new ConfigService({
        MAIL_API_KEY: 'test-api-key',
        MAIL_FROM: 'Clinic <noreply@example.test>',
        MAIL_PROVIDER: 'resend',
      }),
    );

    const error = await provider
      .send({
        html: '',
        idempotencyKey: 'rate-limited-attempt',
        subject: 'subject',
        text: 'text',
        to: 'owner@example.test',
      })
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(MailDeliveryError);
    expect(error).toMatchObject({
      code: 'MAIL_PROVIDER_RATE_LIMITED',
      providerStatus: 429,
    });
    expect(JSON.stringify(error)).not.toContain('sensitive provider detail');
  });
});
