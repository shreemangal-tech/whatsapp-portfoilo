import { createHmac } from 'node:crypto';
import { Test } from '@nestjs/testing';

import { describe, expect, it } from 'vitest';

import {
  MESSAGING_PROVIDER,
  MessagingProviderError,
} from '../provider/messaging-provider.js';
import {
  WHATSAPP_PROVIDER_CONFIG,
  type WhatsAppProviderConfig,
} from '../whatsapp.config.js';
import { META_HTTP_CLIENT } from './meta-http-client.js';
import type {
  MetaHttpClient,
  MetaHttpGetRequest,
  MetaHttpRequest,
  MetaHttpResponse,
} from './meta-http-client.js';
import { MetaWhatsAppProvider } from './meta-whatsapp-provider.js';

const connection = {
  accessToken: 'secret-provider-token',
  phoneNumberId: '1234567890',
};
const config: WhatsAppProviderConfig = {
  appSecret: 'test-meta-app-secret',
  graphApiBaseUrl: 'https://graph.facebook.test',
  graphApiVersion: 'v23.0',
  requestTimeoutMs: 2_500,
};

class StubHttpClient implements MetaHttpClient {
  readonly deleteRequests: MetaHttpGetRequest[] = [];
  readonly exchangeRequests: Parameters<
    NonNullable<MetaHttpClient['exchangeCode']>
  >[0][] = [];
  readonly getRequests: MetaHttpGetRequest[] = [];
  readonly requests: MetaHttpRequest[] = [];
  responses: (Error | MetaHttpResponse)[] = [];

  exchangeCode(
    input: Parameters<NonNullable<MetaHttpClient['exchangeCode']>>[0],
  ): Promise<MetaHttpResponse> {
    this.exchangeRequests.push(input);
    return this.response({ body: null, headers: {}, status: 500 });
  }

  delete(input: MetaHttpGetRequest): Promise<MetaHttpResponse> {
    this.deleteRequests.push(input);
    return this.response({ body: { success: true }, headers: {}, status: 200 });
  }

  get(input: MetaHttpGetRequest): Promise<MetaHttpResponse> {
    this.getRequests.push(input);
    return this.response({ body: { data: [] }, headers: {}, status: 200 });
  }

  post(input: MetaHttpRequest): Promise<MetaHttpResponse> {
    this.requests.push(input);
    return this.response({
      body: {
        contacts: [{ wa_id: '14155550100' }],
        messages: [{ id: 'wamid.test-message' }],
      },
      headers: {},
      status: 200,
    });
  }

  private response(fallback: MetaHttpResponse): Promise<MetaHttpResponse> {
    const response = this.responses.shift();
    if (response instanceof Error) throw response;
    return Promise.resolve(response ?? fallback);
  }
}

function provider() {
  const http = new StubHttpClient();
  return { http, provider: new MetaWhatsAppProvider(http, config) };
}

describe('MetaWhatsAppProvider', () => {
  it('retains injectable provider and transport tokens after shared extraction', async () => {
    const http = new StubHttpClient();
    const module = await Test.createTestingModule({
      providers: [
        MetaWhatsAppProvider,
        { provide: META_HTTP_CLIENT, useValue: http },
        { provide: WHATSAPP_PROVIDER_CONFIG, useValue: config },
        { provide: MESSAGING_PROVIDER, useExisting: MetaWhatsAppProvider },
      ],
    }).compile();
    try {
      const adapter = module.get<MetaWhatsAppProvider>(MESSAGING_PROVIDER);
      expect(adapter).toBe(module.get(MetaWhatsAppProvider));
      await adapter.sendText({
        connection: { accessToken: 'synthetic-token', phoneNumberId: '123456' },
        toE164: '+14155550100',
        text: 'Dependency injection verification',
      });
      expect(http.requests).toHaveLength(1);
    } finally {
      await module.close();
    }
  });

  it('registers a phone number with the required Cloud API payload', async () => {
    const setup = provider();
    setup.http.responses.push({
      body: { success: true },
      headers: {},
      status: 200,
    });

    await setup.provider.registerPhoneNumber({
      accessToken: connection.accessToken,
      phoneNumberId: connection.phoneNumberId,
      pin: '042731',
    });

    expect(setup.http.requests).toEqual([
      {
        accessToken: connection.accessToken,
        body: { messaging_product: 'whatsapp', pin: '042731' },
        timeoutMs: 2_500,
        url: 'https://graph.facebook.test/v23.0/1234567890/register',
      },
    ]);
  });

  it('fails closed when Meta rejects phone-number registration', async () => {
    const setup = provider();
    setup.http.responses.push({
      body: {
        error: {
          code: 100,
          message: 'Registration failed',
          type: 'OAuthException',
        },
      },
      headers: {},
      status: 400,
    });

    await expect(
      setup.provider.registerPhoneNumber({
        accessToken: connection.accessToken,
        phoneNumberId: connection.phoneNumberId,
        pin: '381204',
      }),
    ).rejects.toMatchObject({
      code: 'PROVIDER_REQUEST_INVALID',
      retryable: false,
    });
  });

  it('retries bounded transient registration failures with the same PIN', async () => {
    const setup = provider();
    setup.http.responses.push(
      { body: { error: { message: 'temporary' } }, headers: {}, status: 500 },
      {
        body: { error: { message: 'rate limited' } },
        headers: { 'retry-after': '0' },
        status: 429,
      },
      { body: { success: true }, headers: {}, status: 200 },
    );

    await setup.provider.registerPhoneNumber({
      accessToken: connection.accessToken,
      phoneNumberId: connection.phoneNumberId,
      pin: '381204',
    });

    expect(setup.http.requests).toHaveLength(3);
    expect(setup.http.requests.map((request) => request.body)).toEqual([
      { messaging_product: 'whatsapp', pin: '381204' },
      { messaging_product: 'whatsapp', pin: '381204' },
      { messaging_product: 'whatsapp', pin: '381204' },
    ]);
  });

  it('exchanges an Embedded Signup code and subscribes and unsubscribes the WABA', async () => {
    const setup = provider();
    setup.http.responses.push(
      {
        body: { access_token: 'embedded-signup-access-token' },
        headers: {},
        status: 200,
      },
      { body: { success: true }, headers: {}, status: 200 },
    );
    const accessToken = await setup.provider.exchangeEmbeddedSignupCode({
      appId: 'meta-app-id',
      appSecret: 'meta-app-secret-at-least-sixteen',
      code: 'one-time-code',
    });
    await setup.provider.subscribeBusinessAccount({
      accessToken,
      businessAccountId: '99887766',
    });
    await setup.provider.unsubscribeBusinessAccount({
      accessToken,
      businessAccountId: '99887766',
    });
    expect(accessToken).toBe('embedded-signup-access-token');
    expect(setup.http.exchangeRequests).toEqual([
      {
        appId: 'meta-app-id',
        appSecret: 'meta-app-secret-at-least-sixteen',
        code: 'one-time-code',
        timeoutMs: 2_500,
        url: 'https://graph.facebook.test/v23.0/oauth/access_token',
      },
    ]);
    expect(setup.http.requests[0]?.url).toContain('/99887766/subscribed_apps');
    expect(setup.http.deleteRequests[0]?.url).toContain(
      '/99887766/subscribed_apps',
    );
  });

  it('validates the exact WABA and phone identities', async () => {
    const setup = provider();
    setup.http.responses.push(
      {
        body: { id: '99887766', name: 'Clinic WABA' },
        headers: {},
        status: 200,
      },
      {
        body: {
          data: [
            {
              display_phone_number: '+1 415 555 0100',
              id: connection.phoneNumberId,
              verified_name: 'Clinic Reception',
            },
          ],
        },
        headers: {},
        status: 200,
      },
    );

    await expect(
      setup.provider.validateConnection({
        accessToken: connection.accessToken,
        businessAccountId: '99887766',
        phoneNumberId: connection.phoneNumberId,
      }),
    ).resolves.toEqual({
      businessAccountName: 'Clinic WABA',
      displayPhoneNumber: '+1 415 555 0100',
    });
    expect(setup.http.getRequests).toEqual([
      {
        accessToken: connection.accessToken,
        timeoutMs: 2_500,
        url: 'https://graph.facebook.test/v23.0/99887766?fields=id,name',
      },
      {
        accessToken: connection.accessToken,
        timeoutMs: 2_500,
        url: 'https://graph.facebook.test/v23.0/99887766/phone_numbers?fields=id,display_phone_number,verified_name&limit=100',
      },
    ]);
  });

  it('rejects a phone number that is not attached to the selected WABA', async () => {
    const setup = provider();
    setup.http.responses.push(
      {
        body: { id: '99887766', name: 'Clinic WABA' },
        headers: {},
        status: 200,
      },
      { body: { data: [] }, headers: {}, status: 200 },
    );

    await expect(
      setup.provider.validateConnection({
        accessToken: connection.accessToken,
        businessAccountId: '99887766',
        phoneNumberId: connection.phoneNumberId,
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_RESPONSE' });
  });

  it('loads every safe page of the WABA template catalog', async () => {
    const setup = provider();
    setup.http.responses.push(
      {
        body: {
          data: [
            {
              category: 'UTILITY',
              components: [{ text: 'Reminder', type: 'BODY' }],
              language: 'en_US',
              name: 'appointment_reminder',
              status: 'APPROVED',
            },
          ],
          paging: {
            next: 'https://graph.facebook.test/v23.0/templates-page-2',
          },
        },
        headers: {},
        status: 200,
      },
      {
        body: {
          data: [
            {
              components: [],
              language: 'es',
              name: 'appointment_reminder',
              status: 'PENDING',
            },
          ],
        },
        headers: {},
        status: 200,
      },
    );

    await expect(
      setup.provider.listTemplates({
        accessToken: connection.accessToken,
        businessAccountId: '99887766',
      }),
    ).resolves.toEqual([
      {
        category: 'UTILITY',
        components: [{ text: 'Reminder', type: 'BODY' }],
        languageCode: 'en_US',
        name: 'appointment_reminder',
        status: 'APPROVED',
      },
      {
        components: [],
        languageCode: 'es',
        name: 'appointment_reminder',
        status: 'PENDING',
      },
    ]);
    expect(setup.http.getRequests).toEqual([
      {
        accessToken: connection.accessToken,
        timeoutMs: 2_500,
        url: 'https://graph.facebook.test/v23.0/99887766/message_templates?fields=name,language,status,category,components&limit=100',
      },
      {
        accessToken: connection.accessToken,
        timeoutMs: 2_500,
        url: 'https://graph.facebook.test/v23.0/templates-page-2',
      },
    ]);
  });

  it('creates a utility template under the selected WABA', async () => {
    const setup = provider();
    setup.http.responses.push({
      body: { category: 'UTILITY', id: 'template-123', status: 'PENDING' },
      headers: {},
      status: 200,
    });

    await expect(
      setup.provider.createTemplate({
        accessToken: connection.accessToken,
        bodyText: 'Hello {{1}}, your appointment is on {{2}}.',
        businessAccountId: '99887766',
        category: 'UTILITY',
        exampleValues: ['Asha', '12 August at 10:00 AM'],
        footerText: 'Reply to change your appointment.',
        languageCode: 'en_US',
        name: 'appointment_reminder',
      }),
    ).resolves.toMatchObject({
      category: 'UTILITY',
      languageCode: 'en_US',
      name: 'appointment_reminder',
      status: 'PENDING',
    });
    expect(setup.http.requests).toEqual([
      {
        accessToken: connection.accessToken,
        body: {
          category: 'UTILITY',
          components: [
            {
              example: {
                body_text: [['Asha', '12 August at 10:00 AM']],
              },
              text: 'Hello {{1}}, your appointment is on {{2}}.',
              type: 'BODY',
            },
            {
              text: 'Reply to change your appointment.',
              type: 'FOOTER',
            },
          ],
          language: 'en_US',
          name: 'appointment_reminder',
        },
        timeoutMs: 2_500,
        url: 'https://graph.facebook.test/v23.0/99887766/message_templates',
      },
    ]);
  });

  it('sends text through the centrally versioned messages endpoint', async () => {
    const setup = provider();
    const result = await setup.provider.sendText({
      clientCorrelationId: 'c65d9439-f46a-4e09-a9e4-2b989dd1fc7a',
      connection,
      previewUrl: true,
      replyToProviderMessageId: 'wamid.inbound',
      text: 'Your appointment is confirmed.',
      toE164: '+14155550100',
    });

    expect(result).toEqual({
      providerMessageId: 'wamid.test-message',
      recipientId: '14155550100',
    });
    expect(setup.http.requests).toEqual([
      {
        accessToken: 'secret-provider-token',
        body: {
          biz_opaque_callback_data: 'c65d9439-f46a-4e09-a9e4-2b989dd1fc7a',
          context: { message_id: 'wamid.inbound' },
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          text: {
            body: 'Your appointment is confirmed.',
            preview_url: true,
          },
          to: '14155550100',
          type: 'text',
        },
        timeoutMs: 2_500,
        url: 'https://graph.facebook.test/v23.0/1234567890/messages',
      },
    ]);
  });

  it('maps provider-neutral buttons and lists to Meta interactive payloads', async () => {
    const setup = provider();
    await setup.provider.sendInteractive({
      action: {
        buttons: [
          { id: 'confirm', title: 'Confirm' },
          { id: 'change', title: 'Change' },
        ],
        type: 'BUTTONS',
      },
      body: 'Choose an appointment action.',
      connection,
      footer: 'Clinic Reception',
      toE164: '+14155550100',
    });
    await setup.provider.sendInteractive({
      action: {
        buttonText: 'View times',
        sections: [
          {
            rows: [{ description: 'Morning', id: 'slot-1', title: '9:00 AM' }],
            title: 'Available slots',
          },
        ],
        type: 'LIST',
      },
      body: 'Select a time.',
      connection,
      header: 'Tomorrow',
      toE164: '+14155550100',
    });

    expect(setup.http.requests[0]?.body).toMatchObject({
      interactive: {
        action: {
          buttons: [
            { reply: { id: 'confirm', title: 'Confirm' }, type: 'reply' },
            { reply: { id: 'change', title: 'Change' }, type: 'reply' },
          ],
        },
        body: { text: 'Choose an appointment action.' },
        footer: { text: 'Clinic Reception' },
        type: 'button',
      },
      type: 'interactive',
    });
    expect(setup.http.requests[1]?.body).toMatchObject({
      interactive: {
        action: {
          button: 'View times',
          sections: [
            {
              rows: [
                {
                  description: 'Morning',
                  id: 'slot-1',
                  title: '9:00 AM',
                },
              ],
              title: 'Available slots',
            },
          ],
        },
        header: { text: 'Tomorrow', type: 'text' },
        type: 'list',
      },
    });
  });

  it('maps approved templates and read acknowledgements', async () => {
    const setup = provider();
    await setup.provider.sendTemplate({
      components: [
        {
          parameters: [{ text: 'Sam', type: 'TEXT' }],
          type: 'BODY',
        },
        {
          index: 0,
          parameters: [{ payload: 'appointment-id', type: 'PAYLOAD' }],
          subType: 'QUICK_REPLY',
          type: 'BUTTON',
        },
      ],
      connection,
      languageCode: 'en_US',
      templateName: 'appointment_reminder',
      toE164: '+14155550100',
    });
    setup.http.responses.push({
      body: { success: true },
      headers: {},
      status: 200,
    });
    await setup.provider.markRead({
      connection,
      providerMessageId: 'wamid.inbound',
    });

    expect(setup.http.requests[0]?.body).toMatchObject({
      template: {
        components: [
          { parameters: [{ text: 'Sam', type: 'text' }], type: 'body' },
          {
            index: '0',
            parameters: [{ payload: 'appointment-id', type: 'payload' }],
            sub_type: 'quick_reply',
            type: 'button',
          },
        ],
        language: { code: 'en_US' },
        name: 'appointment_reminder',
      },
      type: 'template',
    });
    expect(setup.http.requests[1]?.body).toEqual({
      messaging_product: 'whatsapp',
      message_id: 'wamid.inbound',
      status: 'read',
    });
  });

  it('maps a six-digit code to Meta authentication body and copy-code button parameters', async () => {
    const setup = provider();

    await setup.provider.sendAuthenticationTemplate({
      code: '012345',
      connection,
      languageCode: 'en_US',
      templateName: 'portal_verification',
      toE164: '+14155550100',
    });

    expect(setup.http.requests[0]?.body).toMatchObject({
      template: {
        components: [
          { parameters: [{ text: '012345', type: 'text' }], type: 'body' },
          {
            index: '0',
            parameters: [{ text: '012345', type: 'text' }],
            sub_type: 'url',
            type: 'button',
          },
        ],
        language: { code: 'en_US' },
        name: 'portal_verification',
      },
      type: 'template',
    });
  });

  it('classifies rate limits, authentication errors, and transport failures', async () => {
    const setup = provider();
    setup.http.responses.push(
      {
        body: {
          error: {
            code: 80007,
            error_data: { details: 'Recipient is not on the allowed list.' },
            error_subcode: 2494010,
            error_user_msg: 'Add this recipient to the allowed list.',
            error_user_title: 'Recipient unavailable',
            fbtrace_id: 'TRACE123',
            type: 'OAuthException',
          },
        },
        headers: {
          'retry-after': '17',
          'x-fb-request-id': 'REQUEST123',
        },
        status: 429,
      },
      { body: { error: { code: 190 } }, headers: {}, status: 401 },
      new Error('network unavailable'),
    );
    const input = {
      connection,
      text: 'Hello',
      toE164: '+14155550100',
    };

    await expect(setup.provider.sendText(input)).rejects.toMatchObject({
      code: 'PROVIDER_RATE_LIMITED',
      details: {
        httpStatus: 429,
        providerCode: '80007',
        providerMessage: 'Recipient is not on the allowed list.',
        providerRequestId: 'REQUEST123',
        providerSubcode: '2494010',
        providerTraceId: 'TRACE123',
        providerType: 'OAuthException',
        providerUserMessage: 'Add this recipient to the allowed list.',
        providerUserTitle: 'Recipient unavailable',
        retryAfterSeconds: 17,
      },
      retryable: true,
    });
    await expect(setup.provider.sendText(input)).rejects.toMatchObject({
      code: 'PROVIDER_AUTHENTICATION_FAILED',
      retryable: false,
    });
    await expect(setup.provider.sendText(input)).rejects.toMatchObject({
      code: 'PROVIDER_TRANSIENT_FAILURE',
      retryable: true,
    });
  });

  it('rejects invalid input before transmitting credentials', async () => {
    const setup = provider();
    await expect(
      setup.provider.sendInteractive({
        action: {
          buttons: [
            { id: '1', title: 'One' },
            { id: '2', title: 'Two' },
            { id: '3', title: 'Three' },
            { id: '4', title: 'Four' },
          ],
          type: 'BUTTONS',
        },
        body: 'Too many buttons',
        connection,
        toE164: '+14155550100',
      }),
    ).rejects.toBeInstanceOf(MessagingProviderError);
    expect(setup.http.requests).toHaveLength(0);
  });

  it('verifies Meta signatures with the configured app secret', () => {
    const setup = provider();
    const body = Buffer.from('{"object":"whatsapp_business_account"}');
    const signature = `sha256=${createHmac('sha256', 'test-meta-app-secret').update(body).digest('hex')}`;
    expect(setup.provider.verifyWebhookSignature(body, signature)).toBe(true);
    expect(
      setup.provider.verifyWebhookSignature(body, `${signature.slice(0, -1)}0`),
    ).toBe(false);
    expect(setup.provider.verifyWebhookSignature(body, 'invalid')).toBe(false);
  });

  it('accepts only the active or explicitly configured previous signature', () => {
    const previousAppSecret = 'previous-test-meta-secret';
    const adapter = new MetaWhatsAppProvider(new StubHttpClient(), {
      ...config,
      previousAppSecret,
    });
    const body = Buffer.from('synthetic webhook');
    const signature = (key: string) =>
      `sha256=${createHmac('sha256', key).update(body).digest('hex')}`;
    expect(
      adapter.verifyWebhookSignature(body, signature(previousAppSecret)),
    ).toBe(true);
    expect(
      adapter.verifyWebhookSignature(body, signature('test-meta-app-secret')),
    ).toBe(true);
    expect(adapter.verifyWebhookSignature(body, signature('unknown-key'))).toBe(
      false,
    );
    expect(
      provider().provider.verifyWebhookSignature(
        body,
        signature(previousAppSecret),
      ),
    ).toBe(false);
  });

  it('normalizes inbound messages and delivery statuses', () => {
    const setup = provider();
    const events = setup.provider.parseWebhook({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: '1234567890' },
                messages: [
                  {
                    from: '14155550100',
                    id: 'wamid.inbound',
                    interactive: {
                      button_reply: { id: 'confirm', title: 'Confirm' },
                      type: 'button_reply',
                    },
                    timestamp: '1786134000',
                    type: 'interactive',
                  },
                ],
                statuses: [
                  {
                    biz_opaque_callback_data:
                      'c65d9439-f46a-4e09-a9e4-2b989dd1fc7a',
                    errors: [{ code: 131026, title: 'Message undeliverable' }],
                    id: 'wamid.outbound',
                    recipient_id: '14155550100',
                    status: 'failed',
                    timestamp: '1786134060',
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    expect(events).toEqual([
      {
        content: { id: 'confirm', title: 'Confirm', type: 'BUTTON_REPLY' },
        fromE164: '+14155550100',
        occurredAt: '2026-08-07T20:20:00.000Z',
        phoneNumberId: '1234567890',
        providerEventId: 'wamid.inbound',
        type: 'INBOUND_MESSAGE',
      },
      {
        clientCorrelationId: 'c65d9439-f46a-4e09-a9e4-2b989dd1fc7a',
        failure: { code: '131026', title: 'Message undeliverable' },
        occurredAt: '2026-08-07T20:21:00.000Z',
        phoneNumberId: '1234567890',
        providerEventId: 'wamid.outbound:FAILED:2026-08-07T20:21:00.000Z',
        providerMessageId: 'wamid.outbound',
        recipientE164: '+14155550100',
        status: 'FAILED',
        type: 'MESSAGE_STATUS',
      },
    ]);
  });

  it('retains only valid UUID callback correlation data', () => {
    const setup = provider();
    const correlationId = 'c65d9439-f46a-4e09-a9e4-2b989dd1fc7a';
    const statuses = [
      { id: 'wamid.valid', biz_opaque_callback_data: correlationId },
      { id: 'wamid.malformed', biz_opaque_callback_data: 'not-a-uuid' },
      { id: 'wamid.missing' },
    ].map((status, index) => ({
      ...status,
      recipient_id: '14155550100',
      status: 'sent',
      timestamp: String(1786134060 + index),
    }));

    const events = setup.provider.parseWebhook({
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: '1234567890' },
                statuses,
              },
            },
          ],
        },
      ],
      object: 'whatsapp_business_account',
    });

    expect(events).toHaveLength(3);
    expect(events[0]).toMatchObject({ clientCorrelationId: correlationId });
    expect(events[1]).not.toHaveProperty('clientCorrelationId');
    expect(events[2]).not.toHaveProperty('clientCorrelationId');
  });

  it('normalizes image, audio, and document metadata for the inbox', () => {
    const setup = provider();
    const events = setup.provider.parseWebhook({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: '1234567890' },
                messages: [
                  {
                    from: '14155550100',
                    id: 'wamid.image',
                    image: {
                      caption: 'Clinic entrance photo',
                      id: 'media-image',
                    },
                    timestamp: '1786134000',
                    type: 'image',
                  },
                  {
                    audio: { id: 'media-audio' },
                    from: '14155550100',
                    id: 'wamid.audio',
                    timestamp: '1786134001',
                    type: 'audio',
                  },
                  {
                    document: {
                      caption: 'Referral',
                      filename: 'referral.pdf',
                      id: 'media-document',
                    },
                    from: '14155550100',
                    id: 'wamid.document',
                    timestamp: '1786134002',
                    type: 'document',
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    expect(
      events.map((event) => ('content' in event ? event.content : null)),
    ).toEqual([
      {
        caption: 'Clinic entrance photo',
        mediaId: 'media-image',
        type: 'IMAGE',
      },
      { mediaId: 'media-audio', type: 'AUDIO' },
      {
        caption: 'Referral',
        filename: 'referral.pdf',
        mediaId: 'media-document',
        type: 'DOCUMENT',
      },
    ]);
  });
});
