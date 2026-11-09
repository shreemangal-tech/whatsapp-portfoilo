export interface ProviderConnection {
  accessToken: string;
  phoneNumberId: string;
}

export interface ProviderTemplate {
  category?: string;
  components: unknown[];
  languageCode: string;
  name: string;
  status: string;
}

export interface ListTemplatesInput {
  accessToken: string;
  businessAccountId: string;
}

export interface ListTemplatesPageInput extends ListTemplatesInput {
  after?: string;
}
export interface ProviderTemplatePage {
  templates: ProviderTemplate[];
  nextCursor: string | null;
}

export interface CreateProviderTemplateInput {
  accessToken: string;
  bodyText: string;
  businessAccountId: string;
  category: 'UTILITY';
  exampleValues: string[];
  footerText?: string;
  languageCode: string;
  name: string;
}

export interface ValidateProviderConnectionInput {
  accessToken: string;
  businessAccountId: string;
  phoneNumberId: string;
}

export interface ValidatedProviderConnection {
  businessAccountName?: string;
  displayPhoneNumber?: string;
}

export interface EmbeddedSignupExchangeInput {
  appId: string;
  appSecret: string;
  code: string;
}

export interface RegisterPhoneNumberInput {
  accessToken: string;
  phoneNumberId: string;
  pin: string;
}

interface SendBaseInput {
  clientCorrelationId?: string;
  connection: ProviderConnection;
  replyToProviderMessageId?: string;
  toE164: string;
}

export interface SendTextInput extends SendBaseInput {
  previewUrl?: boolean;
  text: string;
}

export interface InteractiveButton {
  id: string;
  title: string;
}

export interface InteractiveListRow {
  description?: string;
  id: string;
  title: string;
}

export interface InteractiveListSection {
  rows: InteractiveListRow[];
  title?: string;
}

export type InteractiveAction =
  | { buttons: InteractiveButton[]; type: 'BUTTONS' }
  | {
      buttonText: string;
      sections: InteractiveListSection[];
      type: 'LIST';
    };

export interface SendInteractiveInput extends SendBaseInput {
  action: InteractiveAction;
  body: string;
  footer?: string;
  header?: string;
}

export type TemplateParameter =
  { text: string; type: 'TEXT' } | { payload: string; type: 'PAYLOAD' };

export interface TemplateComponent {
  index?: number;
  parameters: TemplateParameter[];
  subType?: 'QUICK_REPLY' | 'URL';
  type: 'BODY' | 'BUTTON' | 'HEADER';
}

export interface SendTemplateInput extends SendBaseInput {
  components?: TemplateComponent[];
  languageCode: string;
  templateName: string;
}

export interface SendAuthenticationTemplateInput extends SendBaseInput {
  code: string;
  languageCode: string;
  templateName: string;
}

export interface MarkReadInput {
  connection: ProviderConnection;
  providerMessageId: string;
}

export interface SendResult {
  providerMessageId: string;
  recipientId?: string;
}

export type ProviderInboundContent =
  | { text: string; type: 'TEXT' }
  | { id: string; title: string; type: 'BUTTON_REPLY' }
  | {
      description?: string;
      id: string;
      title: string;
      type: 'LIST_REPLY';
    }
  | {
      address?: string;
      latitude: number;
      longitude: number;
      name?: string;
      type: 'LOCATION';
    }
  | {
      caption?: string;
      mediaId: string;
      type: 'IMAGE' | 'AUDIO';
    }
  | {
      caption?: string;
      filename?: string;
      mediaId: string;
      type: 'DOCUMENT';
    }
  | { providerType: string; type: 'UNSUPPORTED' };

export type ProviderEvent =
  | {
      content: ProviderInboundContent;
      fromE164: string;
      occurredAt: string;
      phoneNumberId: string;
      providerEventId: string;
      type: 'INBOUND_MESSAGE';
    }
  | {
      clientCorrelationId?: string;
      failure?: { code: string; message?: string; title?: string };
      occurredAt: string;
      phoneNumberId: string;
      providerEventId: string;
      providerMessageId: string;
      recipientE164: string;
      status: 'DELIVERED' | 'FAILED' | 'READ' | 'SENT';
      type: 'MESSAGE_STATUS';
    };

export interface MessagingProvider {
  createTemplate(input: CreateProviderTemplateInput): Promise<ProviderTemplate>;
  exchangeEmbeddedSignupCode(
    input: EmbeddedSignupExchangeInput,
  ): Promise<string>;
  listTemplates(input: ListTemplatesInput): Promise<ProviderTemplate[]>;
  markRead(input: MarkReadInput): Promise<void>;
  parseWebhook(payload: unknown): ProviderEvent[];
  sendInteractive(input: SendInteractiveInput): Promise<SendResult>;
  sendAuthenticationTemplate(
    input: SendAuthenticationTemplateInput,
  ): Promise<SendResult>;
  sendTemplate(input: SendTemplateInput): Promise<SendResult>;
  sendText(input: SendTextInput): Promise<SendResult>;
  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean;
  validateConnection(
    input: ValidateProviderConnectionInput,
  ): Promise<ValidatedProviderConnection>;
  registerPhoneNumber(input: RegisterPhoneNumberInput): Promise<void>;
  subscribeBusinessAccount(input: {
    accessToken: string;
    businessAccountId: string;
  }): Promise<void>;
  unsubscribeBusinessAccount(input: {
    accessToken: string;
    businessAccountId: string;
  }): Promise<void>;
}

export const MESSAGING_PROVIDER = Symbol('MESSAGING_PROVIDER');

export type MessagingProviderErrorCode =
  | 'PROVIDER_AUTHENTICATION_FAILED'
  | 'PROVIDER_INVALID_RESPONSE'
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_REQUEST_INVALID'
  | 'PROVIDER_TRANSIENT_FAILURE';

export class MessagingProviderError extends Error {
  constructor(
    readonly code: MessagingProviderErrorCode,
    message: string,
    readonly retryable: boolean,
    readonly details: {
      httpStatus?: number;
      providerCode?: string;
      providerMessage?: string;
      providerRequestId?: string;
      providerSubcode?: string;
      providerTraceId?: string;
      providerType?: string;
      providerUserMessage?: string;
      providerUserTitle?: string;
      retryAfterSeconds?: number;
      sendOutcome?: 'KNOWN_REJECTED' | 'UNKNOWN';
    } = {},
  ) {
    super(message);
    this.name = 'MessagingProviderError';
  }
}

/** A received 5xx may follow an applied mutation; only explicit 4xx rejection
 * is evidence that it is safe for a caller to consider a bounded retry. */
export function isKnownRejectedMutation(
  error: unknown,
): error is MessagingProviderError {
  return (
    error instanceof MessagingProviderError &&
    error.details.sendOutcome === 'KNOWN_REJECTED' &&
    error.details.httpStatus !== undefined &&
    error.details.httpStatus >= 400 &&
    error.details.httpStatus < 500
  );
}
