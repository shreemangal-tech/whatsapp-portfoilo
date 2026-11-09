import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { MAIL_PROVIDER, type MailProvider } from './mail-provider.js';

@Injectable()
export class MailService {
  constructor(
    @Inject(MAIL_PROVIDER) private readonly provider: MailProvider,
    private readonly config: ConfigService,
  ) {}

  sendOwnerActivation(input: {
    clinicName: string;
    email: string;
    idempotencyKey: string;
    name: string;
    token: string;
  }): Promise<void> {
    const baseUrl = this.config.getOrThrow<string>('ADMIN_BASE_URL');
    const activationUrl = `${baseUrl.replace(/\/$/, '')}/#owner-activate=${encodeURIComponent(input.token)}`;
    const safeName = this.escapeHtml(input.name);
    const safeClinic = this.escapeHtml(input.clinicName);
    const safeUrl = this.escapeHtml(activationUrl);
    return this.provider.send({
      html: `<p>Hello ${safeName},</p><p>You have been invited to manage ${safeClinic}.</p><p><a href="${safeUrl}">Verify your email and create your password</a></p><p>This secure link expires in 24 hours and can be used once.</p>`,
      idempotencyKey: input.idempotencyKey,
      subject: 'Activate your clinic owner account',
      text: `Hello ${input.name},\n\nYou have been invited to manage ${input.clinicName}. Verify your email and create your password:\n${activationUrl}\n\nThis secure link expires in 24 hours and can be used once.`,
      to: input.email,
    });
  }

  sendPasswordReset(input: {
    email: string;
    idempotencyKey: string;
    name: string;
    token: string;
  }): Promise<void> {
    const baseUrl = this.config.getOrThrow<string>('ADMIN_BASE_URL');
    const resetUrl = `${baseUrl.replace(/\/$/, '')}/#reset-password=${encodeURIComponent(input.token)}`;
    const safeName = this.escapeHtml(input.name);
    const safeUrl = this.escapeHtml(resetUrl);
    return this.provider.send({
      html: `<p>Hello ${safeName},</p><p>We received a request to reset your clinic owner password.</p><p><a href="${safeUrl}">Create a new password</a></p><p>This secure link expires in 1 hour and can be used once. If you did not request this, you can ignore this email.</p>`,
      idempotencyKey: input.idempotencyKey,
      subject: 'Reset your clinic owner password',
      text: `Hello ${input.name},\n\nWe received a request to reset your clinic owner password. Create a new password:\n${resetUrl}\n\nThis secure link expires in 1 hour and can be used once. If you did not request this, you can ignore this email.`,
      to: input.email,
    });
  }

  private escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (character) => {
      const entities: Record<string, string> = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;',
      };
      return entities[character] ?? character;
    });
  }
}
