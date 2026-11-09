import { createHmac, timingSafeEqual } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';

const actionSchema = z.string().regex(/^[a-z][a-z0-9:_]{0,31}$/);
const valueSchema = z
  .string()
  .min(1)
  .max(30)
  .refine((value) => !value.includes('|'));

export interface InteractionPayload {
  action: string;
  clinicId: string;
  conversationId: string;
  entityId?: string;
  expiresAt: Date;
  value?: string;
}

@Injectable()
export class InteractionPayloadCodec {
  private readonly key: Buffer | undefined;

  constructor(config: ConfigService) {
    const interactionSecret = config
      .get<string>('WHATSAPP_INTERACTION_SIGNING_SECRET')
      ?.trim();
    const configured =
      interactionSecret === undefined || interactionSecret === ''
        ? config.get<string>('TOKEN_ENCRYPTION_KEY')?.trim()
        : interactionSecret;
    if (configured === undefined) {
      this.key = undefined;
      return;
    }
    this.key = decodeKey(configured);
    if (this.key.byteLength < 32) {
      throw new Error('The WhatsApp interaction signing key must be 32 bytes.');
    }
  }

  encode(payload: InteractionPayload): string {
    this.requireKey();
    const action = actionSchema.parse(payload.action);
    const clinic = compactUuid(payload.clinicId);
    const conversation = compactUuid(payload.conversationId);
    const entity =
      payload.entityId === undefined ? '-' : compactUuid(payload.entityId);
    const value =
      payload.value === undefined ? '-' : valueSchema.parse(payload.value);
    const expiry = Math.floor(payload.expiresAt.getTime() / 1000).toString(36);
    const body = [
      'v1',
      action,
      clinic,
      conversation,
      entity,
      value,
      expiry,
    ].join('|');
    const token = `${body}|${this.sign(body).toString('base64url')}`;
    if (token.length > 200) {
      throw new Error('WhatsApp interaction payload exceeds 200 characters.');
    }
    return token;
  }

  decode(
    token: string,
    scope: { clinicId: string; conversationId: string; now: Date },
  ): InteractionPayload | null {
    if (this.key === undefined) return null;
    const [
      version,
      action,
      clinic,
      conversation,
      entity,
      value,
      expiry,
      tag,
      extra,
    ] = token.split('|');
    if (
      version !== 'v1' ||
      action === undefined ||
      clinic === undefined ||
      conversation === undefined ||
      entity === undefined ||
      value === undefined ||
      expiry === undefined ||
      tag === undefined ||
      extra !== undefined
    ) {
      return null;
    }
    const body = [
      version,
      action,
      clinic,
      conversation,
      entity,
      value,
      expiry,
    ].join('|');
    const actual = Buffer.from(tag, 'base64url');
    const expected = this.sign(body);
    if (
      actual.byteLength !== expected.byteLength ||
      !timingSafeEqual(actual, expected)
    ) {
      return null;
    }
    try {
      const parsedAction = actionSchema.parse(action);
      const clinicId = expandUuid(clinic);
      const conversationId = expandUuid(conversation);
      const entityId = entity === '-' ? undefined : expandUuid(entity);
      const parsedValue = value === '-' ? undefined : valueSchema.parse(value);
      const expiresAtSeconds = Number.parseInt(expiry, 36);
      if (
        clinicId !== scope.clinicId ||
        conversationId !== scope.conversationId ||
        !Number.isSafeInteger(expiresAtSeconds) ||
        expiresAtSeconds < Math.floor(scope.now.getTime() / 1000)
      ) {
        return null;
      }
      return {
        action: parsedAction,
        clinicId,
        conversationId,
        ...(entityId === undefined ? {} : { entityId }),
        expiresAt: new Date(expiresAtSeconds * 1000),
        ...(parsedValue === undefined ? {} : { value: parsedValue }),
      };
    } catch {
      return null;
    }
  }

  private sign(value: string): Buffer {
    return createHmac('sha256', this.requireKey())
      .update(value)
      .digest()
      .subarray(0, 16);
  }

  private requireKey(): Buffer {
    if (this.key === undefined) {
      throw new Error(
        'WHATSAPP_INTERACTION_SIGNING_SECRET or TOKEN_ENCRYPTION_KEY is required.',
      );
    }
    return this.key;
  }
}

function compactUuid(value: string): string {
  return z.uuid().parse(value).replaceAll('-', '');
}

function expandUuid(value: string): string {
  if (!/^[0-9a-f]{32}$/i.test(value)) throw new Error('Invalid compact UUID.');
  return z
    .uuid()
    .parse(
      `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`,
    );
}

function decodeKey(value: string): Buffer {
  const base64url = Buffer.from(value, 'base64url');
  return base64url.byteLength >= 32 ? base64url : Buffer.from(value, 'utf8');
}
