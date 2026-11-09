import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import {
  MailDeliveryError,
  type MailProvider,
  type SendMailInput,
} from './mail-provider.js';

@Injectable()
export class ResendMailProvider implements MailProvider {
  constructor(private readonly config: ConfigService) {}

  async send(input: SendMailInput): Promise<void> {
    if (this.config.get<string>('MAIL_PROVIDER') !== 'resend') {
      throw new MailDeliveryError('MAIL_PROVIDER_NOT_CONFIGURED');
    }
    const apiKey = this.config.get<string>('MAIL_API_KEY');
    const from = this.config.get<string>('MAIL_FROM');
    if (!apiKey?.trim() || !from?.trim()) {
      throw new MailDeliveryError('MAIL_PROVIDER_NOT_CONFIGURED');
    }
    try {
      const response = await fetch('https://api.resend.com/emails', {
        body: JSON.stringify({
          from,
          html: input.html,
          subject: input.subject,
          text: input.text,
          to: [input.to],
        }),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': input.idempotencyKey,
          'User-Agent': 'clinic-whatsapp-receptionist/1.0',
        },
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        throw new MailDeliveryError(
          response.status === 429
            ? 'MAIL_PROVIDER_RATE_LIMITED'
            : 'MAIL_PROVIDER_REJECTED',
          response.status,
        );
      }
    } catch (error: unknown) {
      if (error instanceof MailDeliveryError) throw error;
      throw new MailDeliveryError('MAIL_PROVIDER_UNAVAILABLE');
    }
  }
}
