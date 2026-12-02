import { verifyMetaWebhookSignature } from './meta-webhook-signature.js';

import { z } from 'zod';

import {
  type CreateProviderTemplateInput,
  type MarkReadInput,
  type ListTemplatesInput,
  type ListTemplatesPageInput,
  type ProviderTemplatePage,
  type MessagingProvider,
  MessagingProviderError,
  type ProviderConnection,
  type ProviderEvent,
  type ProviderTemplate,
  type RegisterPhoneNumberInput,
  type SendInteractiveInput,
  type SendAuthenticationTemplateInput,
  type SendResult,
  type SendTemplateInput,
  type SendTextInput,
  type ValidateProviderConnectionInput,
  type ValidatedProviderConnection,
  type EmbeddedSignupExchangeInput,
} from './messaging-provider.js';
import type { WhatsAppProviderConfig } from './provider-config.js';
import {
  type MetaHttpClient,
  type MetaHttpResponse,
} from './meta-http-client.js';
import { parseMetaWebhook } from './meta-webhook-parser.js';

const connectionSchema = z.object({
  accessToken: z.string().min(1).max(4_096),
  phoneNumberId: z.string().regex(/^\d{1,32}$/),
});
const recipientSchema = z.string().regex(/^\+?[1-9]\d{6,14}$/);
const providerMessageIdSchema = z.string().min(1).max(1_000);
const textInputSchema = z.object({
  clientCorrelationId: z.uuid().optional(),
  connection: connectionSchema,
  previewUrl: z.boolean().optional(),
  replyToProviderMessageId: providerMessageIdSchema.optional(),
  text: z.string().min(1).max(4_096),
  toE164: recipientSchema,
});
const buttonSchema = z.object({
  id: z.string().min(1).max(256),
  title: z.string().min(1).max(20),
});
const listRowSchema = z.object({
  description: z.string().min(1).max(72).optional(),
  id: z.string().min(1).max(200),
  title: z.string().min(1).max(24),
});
const interactiveInputSchema = z
  .object({
    action: z.discriminatedUnion('type', [
      z.object({
        buttons: z.array(buttonSchema).min(1).max(3),
        type: z.literal('BUTTONS'),
      }),
      z.object({
        buttonText: z.string().min(1).max(20),
        sections: z
          .array(
            z.object({
              rows: z.array(listRowSchema).min(1).max(10),
              title: z.string().min(1).max(24).optional(),
            }),
          )
          .min(1)
          .max(10),
        type: z.literal('LIST'),
      }),
    ]),
    body: z.string().min(1).max(1_024),
    clientCorrelationId: z.uuid().optional(),
    connection: connectionSchema,
    footer: z.string().min(1).max(60).optional(),
    header: z.string().min(1).max(60).optional(),
    replyToProviderMessageId: providerMessageIdSchema.optional(),
    toE164: recipientSchema,
  })
  .refine(
    (input) =>
      input.action.type !== 'LIST' ||
      input.action.sections.reduce(
        (total, section) => total + section.rows.length,
        0,
      ) <= 10,
    { message: 'Interactive lists support at most 10 total rows.' },
  );
const templateParameterSchema = z.discriminatedUnion('type', [
  z.object({ text: z.string().min(1).max(1_024), type: z.literal('TEXT') }),
  z.object({ payload: z.string().min(1).max(256), type: z.literal('PAYLOAD') }),
]);
const templateComponentSchema = z.object({
  index: z.number().int().min(0).max(9).optional(),
  parameters: z.array(templateParameterSchema).max(20),
  subType: z.enum(['QUICK_REPLY', 'URL']).optional(),
  type: z.enum(['BODY', 'BUTTON', 'HEADER']),
});
const templateInputSchema = z.object({
  clientCorrelationId: z.uuid().optional(),
  components: z.array(templateComponentSchema).max(20).optional(),
  connection: connectionSchema,
  languageCode: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
  replyToProviderMessageId: providerMessageIdSchema.optional(),
  templateName: z.string().regex(/^[a-z0-9_]{1,512}$/),
  toE164: recipientSchema,
});
const authenticationTemplateInputSchema = z.object({
  clientCorrelationId: z.uuid().optional(),
  code: z.string().regex(/^\d{6}$/),
  connection: connectionSchema,
  languageCode: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
  templateName: z.string().regex(/^[a-z0-9_]{1,512}$/),
  toE164: recipientSchema,
});
const markReadInputSchema = z.object({
  connection: connectionSchema,
  providerMessageId: providerMessageIdSchema,
});
const listTemplatesInputSchema = z.object({
  accessToken: z.string().min(1).max(4_096),
  businessAccountId: z.string().regex(/^\d{1,32}$/),
});
const providerTemplateSchema = z.object({
  category: z.string().min(1).max(100).optional(),
  components: z.array(z.unknown()).default([]),
  language: z.string().min(1).max(35),
  name: z.string().regex(/^[a-z0-9_]{1,512}$/),
  status: z.string().min(1).max(100),
});
const createTemplateInputSchema = z.object({
  accessToken: z.string().min(1).max(4_096),
  bodyText: z.string().trim().min(1).max(1_024),
  businessAccountId: z.string().regex(/^\d{1,32}$/),
  category: z.literal('UTILITY'),
  exampleValues: z.array(z.string().trim().min(1).max(1_024)).max(10),
  footerText: z.string().trim().min(1).max(60).optional(),
  languageCode: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
  name: z.string().regex(/^[a-z0-9_]{1,512}$/),
});
const createTemplateResponseSchema = z.object({
  category: z.string().min(1).max(100).optional(),
  id: z.union([z.string().min(1), z.number()]),
  status: z.string().min(1).max(100).default('PENDING'),
});
const templatePageSchema = z.object({
  data: z.array(providerTemplateSchema),
  paging: z.object({ next: z.url().optional() }).optional(),
});
const validateConnectionInputSchema = z.object({
  accessToken: z.string().min(1).max(4_096),
  businessAccountId: z.string().regex(/^\d{1,32}$/),
  phoneNumberId: z.string().regex(/^\d{1,32}$/),
});
const businessAccountSchema = z.object({
  id: z.string(),
  name: z.string().min(1).optional(),
});
const phoneNumberSchema = z.object({
  display_phone_number: z.string().min(1).optional(),
  id: z.string(),
  verified_name: z.string().min(1).optional(),
});
const phoneNumberPageSchema = z.object({
  data: z.array(phoneNumberSchema),
  paging: z.object({ next: z.url().optional() }).optional(),
});
const embeddedSignupExchangeSchema = z.object({
  appId: z.string().min(1).max(100),
  appSecret: z.string().min(16).max(512),
  code: z.string().min(8).max(4_096),
});
const accessTokenResponseSchema = z.object({
  access_token: z.string().min(16).max(4_096),
});
const registerPhoneNumberInputSchema = z.object({
  accessToken: z.string().min(1).max(4_096),
  phoneNumberId: z.string().regex(/^\d{1,32}$/),
  pin: z.string().regex(/^\d{6}$/),
});

export class MetaWhatsAppProvider implements MessagingProvider {
  constructor(
    private readonly http: MetaHttpClient,
    private readonly config: WhatsAppProviderConfig,
  ) {}

  async createTemplate(
    input: CreateProviderTemplateInput,
  ): Promise<ProviderTemplate> {
    const parsed = this.validate(createTemplateInputSchema, input);
    const components: Record<string, unknown>[] = [
      {
        ...(parsed.exampleValues.length === 0
          ? {}
          : { example: { body_text: [parsed.exampleValues] } }),
        text: parsed.bodyText,
        type: 'BODY',
      },
      ...(parsed.footerText === undefined
        ? []
        : [{ text: parsed.footerText, type: 'FOOTER' }]),
    ];
    try {
      const response = await this.http.post({
        accessToken: parsed.accessToken,
        body: {
          category: parsed.category,
          components,
          language: parsed.languageCode,
          name: parsed.name,
        },
        timeoutMs: this.config.requestTimeoutMs,
        url: `${this.config.graphApiBaseUrl}/${this.config.graphApiVersion}/${parsed.businessAccountId}/message_templates`,
      });
      if (response.status < 200 || response.status >= 300) {
        throw this.responseError(response);
      }
      const result = createTemplateResponseSchema.safeParse(response.body);
      if (!result.success) {
        throw new MessagingProviderError(
          'PROVIDER_INVALID_RESPONSE',
          'Meta returned an invalid template creation response.',
          false,
          { httpStatus: response.status, sendOutcome: 'UNKNOWN' },
        );
      }
      return {
        category: result.data.category ?? parsed.category,
        components,
        languageCode: parsed.languageCode,
        name: parsed.name,
        status: result.data.status,
      };
    } catch (error: unknown) {
      if (error instanceof MessagingProviderError) throw error;
      throw new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'The Meta template creation request failed.',
        true,
        { sendOutcome: 'UNKNOWN' },
      );
    }
  }

  async listTemplates(input: ListTemplatesInput): Promise<ProviderTemplate[]> {
    const parsed = this.validate(listTemplatesInputSchema, input);
    const root = `${this.config.graphApiBaseUrl}/${this.config.graphApiVersion}`;
    let next: string | undefined =
      `${root}/${parsed.businessAccountId}/message_templates` +
      '?fields=name,language,status,category,components&limit=100';
    const templates: ProviderTemplate[] = [];
    for (let page = 0; next !== undefined && page < 20; page += 1) {
      this.assertSafePaginationUrl(next, root);
      const response = await this.read(parsed.accessToken, next);
      const result = templatePageSchema.safeParse(response.body);
      if (!result.success) {
        throw new MessagingProviderError(
          'PROVIDER_INVALID_RESPONSE',
          'Meta returned an invalid template response.',
          true,
          { httpStatus: response.status },
        );
      }
      templates.push(
        ...result.data.data.map((template) => ({
          ...(template.category === undefined
            ? {}
            : { category: template.category }),
          components: template.components,
          languageCode: template.language,
          name: template.name,
          status: template.status,
        })),
      );
      next = result.data.paging?.next;
    }
    if (next !== undefined) {
      throw new MessagingProviderError(
        'PROVIDER_INVALID_RESPONSE',
        'Meta template pagination exceeded the safety limit.',
        true,
      );
    }
    return templates;
  }

  /** One account-bound read. Persist only its opaque cursor, never Meta's URL. */
  async listTemplatesPage(
    input: ListTemplatesPageInput,
  ): Promise<ProviderTemplatePage> {
    const parsed = this.validate(
      listTemplatesInputSchema.extend({
        after: z.string().min(1).max(2048).optional(),
      }),
      input,
    );
    const root = `${this.config.graphApiBaseUrl}/${this.config.graphApiVersion}`;
    const endpoint = `${root}/${parsed.businessAccountId}/message_templates`;
    const query = new URLSearchParams({
      fields: 'name,language,status,category,components',
      limit: '100',
    });
    if (parsed.after) query.set('after', parsed.after);
    const response = await this.read(
      parsed.accessToken,
      endpoint + '?' + query.toString(),
    );
    const result = templatePageSchema.safeParse(response.body);
    if (!result.success || result.data.data.length > 100)
      throw new MessagingProviderError(
        'PROVIDER_INVALID_RESPONSE',
        'Meta returned an invalid template page.',
        true,
      );
    let nextCursor: string | null = null;
    if (result.data.paging?.next) {
      this.assertSafePaginationUrl(result.data.paging.next, root);
      const next = new URL(result.data.paging.next),
        expected = new URL(endpoint);
      const cursor = z
        .string()
        .min(1)
        .max(2048)
        .safeParse(next.searchParams.get('after'));
      if (
        next.pathname !== expected.pathname ||
        !cursor.success ||
        cursor.data === parsed.after
      )
        throw new MessagingProviderError(
          'PROVIDER_INVALID_RESPONSE',
          'Meta returned invalid account pagination.',
          false,
        );
      nextCursor = cursor.data;
    }
    return {
      templates: result.data.data.map((template) => ({
        ...(template.category === undefined
          ? {}
          : { category: template.category }),
        name: template.name,
        languageCode: template.language,
        status: template.status,
        components: template.components,
      })),
      nextCursor,
    };
  }

  async exchangeEmbeddedSignupCode(
    input: EmbeddedSignupExchangeInput,
  ): Promise<string> {
    const parsed = this.validate(embeddedSignupExchangeSchema, input);
    if (this.http.exchangeCode === undefined) {
      throw new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'The Meta code exchange transport is unavailable.',
        true,
      );
    }
    try {
      const response = await this.http.exchangeCode({
        ...parsed,
        timeoutMs: this.config.requestTimeoutMs,
        url: `${this.config.graphApiBaseUrl}/${this.config.graphApiVersion}/oauth/access_token`,
      });
      if (response.status < 200 || response.status >= 300) {
        throw this.responseError(response);
      }
      const result = accessTokenResponseSchema.safeParse(response.body);
      if (!result.success) {
        throw new MessagingProviderError(
          'PROVIDER_INVALID_RESPONSE',
          'Meta returned an invalid Embedded Signup token response.',
          false,
        );
      }
      return result.data.access_token;
    } catch (error: unknown) {
      if (error instanceof MessagingProviderError) throw error;
      throw new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'The Meta Embedded Signup code exchange failed.',
        true,
      );
    }
  }

  async subscribeBusinessAccount(input: {
    accessToken: string;
    businessAccountId: string;
  }): Promise<void> {
    const parsed = this.validate(listTemplatesInputSchema, input);
    try {
      const response = await this.http.post({
        accessToken: parsed.accessToken,
        body: {},
        timeoutMs: this.config.requestTimeoutMs,
        url: `${this.config.graphApiBaseUrl}/${this.config.graphApiVersion}/${parsed.businessAccountId}/subscribed_apps`,
      });
      if (response.status < 200 || response.status >= 300) {
        throw this.responseError(response);
      }
      if (
        typeof response.body !== 'object' ||
        response.body === null ||
        !('success' in response.body) ||
        response.body.success !== true
      ) {
        throw new MessagingProviderError(
          'PROVIDER_INVALID_RESPONSE',
          'Meta did not confirm the WABA webhook subscription.',
          false,
        );
      }
    } catch (error: unknown) {
      if (error instanceof MessagingProviderError) throw error;
      throw new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'The WABA webhook subscription request failed.',
        true,
      );
    }
  }

  async registerPhoneNumber(input: RegisterPhoneNumberInput): Promise<void> {
    const parsed = this.validate(registerPhoneNumberInputSchema, input);
    try {
      const response = await this.retryOnboardingRequest(() =>
        this.http.post({
          accessToken: parsed.accessToken,
          body: { messaging_product: 'whatsapp', pin: parsed.pin },
          timeoutMs: this.config.requestTimeoutMs,
          url: `${this.config.graphApiBaseUrl}/${this.config.graphApiVersion}/${parsed.phoneNumberId}/register`,
        }),
      );
      if (
        typeof response.body !== 'object' ||
        response.body === null ||
        !('success' in response.body) ||
        response.body.success !== true
      ) {
        throw new MessagingProviderError(
          'PROVIDER_INVALID_RESPONSE',
          'Meta did not confirm the phone-number registration.',
          false,
        );
      }
    } catch (error: unknown) {
      if (error instanceof MessagingProviderError) throw error;
      throw new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'The phone-number registration request failed.',
        true,
      );
    }
  }

  private async retryOnboardingRequest(
    operation: () => Promise<MetaHttpResponse>,
  ): Promise<MetaHttpResponse> {
    const startedAt = Date.now();
    const totalTimeCapMs = Math.min(45_000, this.config.requestTimeoutMs * 3);
    let lastError: MessagingProviderError | undefined;
    const attempts = this.config.onboardingRetryAttempts ?? 3;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const response = await operation();
        if (response.status >= 200 && response.status < 300) return response;
        const error = this.responseError(response);
        if (!error.retryable) throw error;
        lastError = error;
      } catch (error: unknown) {
        if (error instanceof MessagingProviderError && !error.retryable) {
          throw error;
        }
        lastError =
          error instanceof MessagingProviderError
            ? error
            : new MessagingProviderError(
                'PROVIDER_TRANSIENT_FAILURE',
                'The Meta onboarding request failed.',
                true,
              );
      }
      if (attempt === attempts || Date.now() - startedAt >= totalTimeCapMs)
        break;
      const delayMs =
        150 * 2 ** (attempt - 1) + Math.floor(Math.random() * 150);
      if (Date.now() - startedAt + delayMs >= totalTimeCapMs) break;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    throw (
      lastError ??
      new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'The Meta onboarding request failed.',
        true,
      )
    );
  }

  async unsubscribeBusinessAccount(input: {
    accessToken: string;
    businessAccountId: string;
  }): Promise<void> {
    const parsed = this.validate(listTemplatesInputSchema, input);
    if (this.http.delete === undefined) {
      throw new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'The WABA webhook unsubscribe transport is unavailable.',
        true,
      );
    }
    try {
      const response = await this.http.delete({
        accessToken: parsed.accessToken,
        timeoutMs: this.config.requestTimeoutMs,
        url: `${this.config.graphApiBaseUrl}/${this.config.graphApiVersion}/${parsed.businessAccountId}/subscribed_apps`,
      });
      if (response.status < 200 || response.status >= 300) {
        throw this.responseError(response);
      }
      if (
        typeof response.body !== 'object' ||
        response.body === null ||
        !('success' in response.body) ||
        response.body.success !== true
      ) {
        throw new MessagingProviderError(
          'PROVIDER_INVALID_RESPONSE',
          'Meta did not confirm the WABA webhook unsubscribe.',
          false,
        );
      }
    } catch (error: unknown) {
      if (error instanceof MessagingProviderError) throw error;
      throw new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'The WABA webhook unsubscribe request failed.',
        true,
      );
    }
  }

  async validateConnection(
    input: ValidateProviderConnectionInput,
  ): Promise<ValidatedProviderConnection> {
    const parsed = this.validate(validateConnectionInputSchema, input);
    const root = `${this.config.graphApiBaseUrl}/${this.config.graphApiVersion}`;
    const [businessResponse, phone] = await Promise.all([
      this.read(
        parsed.accessToken,
        `${root}/${parsed.businessAccountId}?fields=id,name`,
      ),
      this.findBusinessPhoneNumber(
        parsed.accessToken,
        parsed.businessAccountId,
        parsed.phoneNumberId,
        root,
      ),
    ]);
    const business = businessAccountSchema.safeParse(businessResponse.body);
    if (
      !business.success ||
      phone === undefined ||
      business.data.id !== parsed.businessAccountId
    ) {
      throw new MessagingProviderError(
        'PROVIDER_INVALID_RESPONSE',
        'Meta returned assets that do not match the configured connection.',
        false,
      );
    }
    return {
      ...(business.data.name === undefined
        ? {}
        : { businessAccountName: business.data.name }),
      ...(phone.display_phone_number === undefined
        ? {}
        : { displayPhoneNumber: phone.display_phone_number }),
    };
  }

  async sendText(input: SendTextInput): Promise<SendResult> {
    const parsed = this.validate(textInputSchema, input);
    return this.send(parsed.connection, {
      ...this.basePayload(
        parsed.toE164,
        parsed.replyToProviderMessageId,
        parsed.clientCorrelationId,
      ),
      text: {
        body: parsed.text,
        preview_url: parsed.previewUrl ?? false,
      },
      type: 'text',
    });
  }

  async sendInteractive(input: SendInteractiveInput): Promise<SendResult> {
    const parsed = this.validate(interactiveInputSchema, input);
    const action =
      parsed.action.type === 'BUTTONS'
        ? {
            buttons: parsed.action.buttons.map((button) => ({
              reply: { id: button.id, title: button.title },
              type: 'reply',
            })),
          }
        : {
            button: parsed.action.buttonText,
            sections: parsed.action.sections.map((section) => ({
              rows: section.rows.map((row) => ({
                ...(row.description === undefined
                  ? {}
                  : { description: row.description }),
                id: row.id,
                title: row.title,
              })),
              ...(section.title === undefined ? {} : { title: section.title }),
            })),
          };
    return this.send(parsed.connection, {
      ...this.basePayload(
        parsed.toE164,
        parsed.replyToProviderMessageId,
        parsed.clientCorrelationId,
      ),
      interactive: {
        action,
        body: { text: parsed.body },
        ...(parsed.footer === undefined
          ? {}
          : { footer: { text: parsed.footer } }),
        ...(parsed.header === undefined
          ? {}
          : { header: { text: parsed.header, type: 'text' } }),
        type: parsed.action.type === 'BUTTONS' ? 'button' : 'list',
      },
      type: 'interactive',
    });
  }

  async sendTemplate(input: SendTemplateInput): Promise<SendResult> {
    const parsed = this.validate(templateInputSchema, input);
    return this.send(parsed.connection, {
      ...this.basePayload(
        parsed.toE164,
        parsed.replyToProviderMessageId,
        parsed.clientCorrelationId,
      ),
      template: {
        ...(parsed.components === undefined
          ? {}
          : {
              components: parsed.components.map((component) =>
                this.templateComponent(component),
              ),
            }),
        language: { code: parsed.languageCode },
        name: parsed.templateName,
      },
      type: 'template',
    });
  }

  async sendAuthenticationTemplate(
    input: SendAuthenticationTemplateInput,
  ): Promise<SendResult> {
    const parsed = this.validate(authenticationTemplateInputSchema, input);
    return this.sendTemplate({
      ...(parsed.clientCorrelationId === undefined
        ? {}
        : { clientCorrelationId: parsed.clientCorrelationId }),
      components: [
        {
          parameters: [{ text: parsed.code, type: 'TEXT' }],
          type: 'BODY',
        },
        {
          index: 0,
          parameters: [{ text: parsed.code, type: 'TEXT' }],
          subType: 'URL',
          type: 'BUTTON',
        },
      ],
      connection: parsed.connection,
      languageCode: parsed.languageCode,
      templateName: parsed.templateName,
      toE164: parsed.toE164,
    });
  }

  async markRead(input: MarkReadInput): Promise<void> {
    const parsed = this.validate(markReadInputSchema, input);
    await this.request(parsed.connection, {
      messaging_product: 'whatsapp',
      message_id: parsed.providerMessageId,
      status: 'read',
    });
  }

  parseWebhook(payload: unknown): ProviderEvent[] {
    return parseMetaWebhook(payload);
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
    return (
      verifyMetaWebhookSignature(this.config.appSecret, rawBody, signature) ||
      verifyMetaWebhookSignature(
        this.config.previousAppSecret,
        rawBody,
        signature,
      )
    );
  }

  private async send(
    connection: ProviderConnection,
    payload: Record<string, unknown>,
  ): Promise<SendResult> {
    const response = await this.request(connection, payload);
    const messageId = this.stringAt(response.body, 'messages', 0, 'id');
    if (messageId === undefined) {
      throw new MessagingProviderError(
        'PROVIDER_INVALID_RESPONSE',
        'Meta returned an invalid WhatsApp send response.',
        true,
        { httpStatus: response.status, sendOutcome: 'UNKNOWN' },
      );
    }
    const recipientId = this.stringAt(response.body, 'contacts', 0, 'wa_id');
    return {
      providerMessageId: messageId,
      ...(recipientId === undefined ? {} : { recipientId }),
    };
  }

  private async request(
    connection: ProviderConnection,
    payload: Record<string, unknown>,
  ): Promise<MetaHttpResponse> {
    try {
      const response = await this.http.post({
        accessToken: connection.accessToken,
        body: payload,
        timeoutMs: this.config.requestTimeoutMs,
        url: `${this.config.graphApiBaseUrl}/${this.config.graphApiVersion}/${connection.phoneNumberId}/messages`,
      });
      if (response.status >= 200 && response.status < 300) return response;
      throw this.responseError(response);
    } catch (error: unknown) {
      if (error instanceof MessagingProviderError) throw error;
      throw new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'The WhatsApp provider request failed.',
        true,
        { sendOutcome: 'UNKNOWN' },
      );
    }
  }

  private async read(
    accessToken: string,
    url: string,
  ): Promise<MetaHttpResponse> {
    try {
      const response = await this.http.get({
        accessToken,
        timeoutMs: this.config.requestTimeoutMs,
        url,
      });
      if (response.status >= 200 && response.status < 300) return response;
      throw this.responseError(response);
    } catch (error: unknown) {
      if (error instanceof MessagingProviderError) throw error;
      throw new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'The WhatsApp provider request failed.',
        true,
      );
    }
  }

  private assertSafePaginationUrl(url: string, root: string): void {
    const candidate = new URL(url);
    const expected = new URL(root);
    if (
      candidate.origin !== expected.origin ||
      !candidate.pathname.startsWith(`${expected.pathname}/`)
    ) {
      throw new MessagingProviderError(
        'PROVIDER_INVALID_RESPONSE',
        'Meta returned an unsafe template pagination URL.',
        false,
      );
    }
  }

  private responseError(response: MetaHttpResponse): MessagingProviderError {
    const providerCode = this.stringOrNumberAt(response.body, 'error', 'code');
    const providerSubcode = this.stringOrNumberAt(
      response.body,
      'error',
      'error_subcode',
    );
    const providerType = this.stringAt(response.body, 'error', 'type')?.slice(
      0,
      100,
    );
    const providerUserTitle = this.stringAt(
      response.body,
      'error',
      'error_user_title',
    )?.slice(0, 300);
    const providerUserMessage = this.stringAt(
      response.body,
      'error',
      'error_user_msg',
    )?.slice(0, 500);
    const providerMessage = (
      this.stringAt(response.body, 'error', 'error_data', 'details') ??
      this.stringAt(response.body, 'error', 'message') ??
      providerUserMessage
    )?.slice(0, 500);
    const providerTraceId = (
      this.stringAt(response.body, 'error', 'fbtrace_id') ??
      response.headers['x-fb-trace-id']
    )?.slice(0, 200);
    const providerRequestId = response.headers['x-fb-request-id']?.slice(
      0,
      200,
    );
    const retryAfter = Number(response.headers['retry-after']);
    const details = {
      httpStatus: response.status,
      sendOutcome: 'KNOWN_REJECTED' as const,
      ...(providerCode === undefined ? {} : { providerCode }),
      ...(providerMessage === undefined ? {} : { providerMessage }),
      ...(providerRequestId === undefined ? {} : { providerRequestId }),
      ...(providerSubcode === undefined ? {} : { providerSubcode }),
      ...(providerTraceId === undefined ? {} : { providerTraceId }),
      ...(providerType === undefined ? {} : { providerType }),
      ...(providerUserMessage === undefined ? {} : { providerUserMessage }),
      ...(providerUserTitle === undefined ? {} : { providerUserTitle }),
      ...(Number.isFinite(retryAfter) && retryAfter >= 0
        ? { retryAfterSeconds: retryAfter }
        : {}),
    };
    if (response.status === 401 || response.status === 403) {
      return new MessagingProviderError(
        'PROVIDER_AUTHENTICATION_FAILED',
        'Meta rejected the WhatsApp credentials.',
        false,
        details,
      );
    }
    if (response.status === 429) {
      return new MessagingProviderError(
        'PROVIDER_RATE_LIMITED',
        'Meta rate-limited the WhatsApp request.',
        true,
        details,
      );
    }
    if (response.status >= 500) {
      return new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'Meta is temporarily unable to process the WhatsApp request.',
        true,
        details,
      );
    }
    return new MessagingProviderError(
      'PROVIDER_REQUEST_INVALID',
      'Meta rejected the WhatsApp request.',
      false,
      details,
    );
  }

  private async findBusinessPhoneNumber(
    accessToken: string,
    businessAccountId: string,
    phoneNumberId: string,
    root: string,
  ): Promise<z.output<typeof phoneNumberSchema> | undefined> {
    let next: string | undefined =
      `${root}/${businessAccountId}/phone_numbers` +
      '?fields=id,display_phone_number,verified_name&limit=100';
    for (
      let pageIndex = 0;
      next !== undefined && pageIndex < 20;
      pageIndex += 1
    ) {
      this.assertSafePaginationUrl(next, root);
      const response = await this.read(accessToken, next);
      const page = phoneNumberPageSchema.safeParse(response.body);
      if (!page.success) {
        throw new MessagingProviderError(
          'PROVIDER_INVALID_RESPONSE',
          'Meta returned an invalid WABA phone-number response.',
          false,
          { httpStatus: response.status },
        );
      }
      const phone = page.data.data.find(({ id }) => id === phoneNumberId);
      if (phone !== undefined) return phone;
      next = page.data.paging?.next;
    }
    if (next !== undefined) {
      throw new MessagingProviderError(
        'PROVIDER_INVALID_RESPONSE',
        'Meta phone-number pagination exceeded the safety limit.',
        false,
      );
    }
    return undefined;
  }

  private basePayload(
    toE164: string,
    replyTo?: string,
    clientCorrelationId?: string,
  ) {
    return {
      ...(clientCorrelationId === undefined
        ? {}
        : { biz_opaque_callback_data: clientCorrelationId }),
      ...(replyTo === undefined ? {} : { context: { message_id: replyTo } }),
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: toE164.replace(/^\+/, ''),
    };
  }

  private templateComponent(
    component: z.output<typeof templateComponentSchema>,
  ) {
    return {
      ...(component.index === undefined
        ? {}
        : { index: component.index.toString() }),
      parameters: component.parameters.map((parameter) =>
        parameter.type === 'TEXT'
          ? { text: parameter.text, type: 'text' }
          : { payload: parameter.payload, type: 'payload' },
      ),
      ...(component.subType === undefined
        ? {}
        : { sub_type: component.subType.toLowerCase() }),
      type: component.type.toLowerCase(),
    };
  }

  private validate<T>(schema: z.ZodType<T>, input: unknown): T {
    const result = schema.safeParse(input);
    if (result.success) return result.data;
    throw new MessagingProviderError(
      'PROVIDER_REQUEST_INVALID',
      'The WhatsApp provider request is invalid.',
      false,
    );
  }

  private stringAt(value: unknown, ...path: (number | string)[]) {
    const result = this.valueAt(value, ...path);
    return typeof result === 'string' && result !== '' ? result : undefined;
  }

  private stringOrNumberAt(
    value: unknown,
    ...path: (number | string)[]
  ): string | undefined {
    const result = this.valueAt(value, ...path);
    return typeof result === 'string' || typeof result === 'number'
      ? String(result)
      : undefined;
  }

  private valueAt(value: unknown, ...path: (number | string)[]): unknown {
    let current = value;
    for (const segment of path) {
      if (typeof segment === 'number') {
        if (!Array.isArray(current)) return undefined;
        current = current[segment];
      } else {
        if (typeof current !== 'object' || current === null) return undefined;
        current = (current as Record<string, unknown>)[segment];
      }
    }
    return current;
  }
}
