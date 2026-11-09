export const MAIL_PROVIDER = Symbol('MAIL_PROVIDER');

export interface SendMailInput {
  html: string;
  idempotencyKey: string;
  subject: string;
  text: string;
  to: string;
}

export interface MailProvider {
  send(input: SendMailInput): Promise<void>;
}

export class MailDeliveryError extends Error {
  constructor(
    readonly code = 'MAIL_PROVIDER_REJECTED',
    readonly providerStatus: number | null = null,
  ) {
    super('Transactional email delivery failed.');
    this.name = 'MailDeliveryError';
  }
}
