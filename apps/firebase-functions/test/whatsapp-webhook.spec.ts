import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyMetaWebhookSignature } from '@clinic/whatsapp';
import { firebaseWebhookConfig } from '../src/whatsapp/webhook-records.js';

describe('receive-only webhook configuration and signature', () => {
  it('has no provider/configuration by default and rejects partial or mismatched apps without echoing secrets', () => {
    expect(firebaseWebhookConfig({})).toBeNull();
    for (const env of [
      { FIREBASE_META_WEBHOOK_APP_ID: '123' },
      {
        FIREBASE_META_WEBHOOK_APP_ID: '123',
        FIREBASE_META_WEBHOOK_APP_SECRET: 'synthetic-webhook-secret',
        META_APP_ID: '456',
      },
      {
        FIREBASE_META_WEBHOOK_APP_ID: '123',
        FIREBASE_META_WEBHOOK_APP_SECRET: 'synthetic-webhook-secret',
        META_APP_SECRET: 'different-secret',
      },
    ])
      expect(() => firebaseWebhookConfig(env)).toThrow(
        'WHATSAPP_WEBHOOK_CONFIGURATION_INVALID',
      );
  });
  it('supports independent receive-only credentials and optional platform challenges', () => {
    expect(
      firebaseWebhookConfig({
        FIREBASE_META_WEBHOOK_APP_ID: '123',
        FIREBASE_META_WEBHOOK_APP_SECRET: 'synthetic-webhook-secret',
      }),
    ).toEqual({ appId: '123', appSecret: 'synthetic-webhook-secret' });
  });
  it('verifies original bytes and rejects malformed, missing and altered signatures', () => {
    const raw = Buffer.from('{ "object": "whatsapp_business_account" }'),
      secret = 'synthetic-only-secret';
    const signature =
      'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
    expect(verifyMetaWebhookSignature(secret, raw, signature)).toBe(true);
    expect(
      verifyMetaWebhookSignature(
        secret,
        Buffer.from(raw.toString().replaceAll(' ', '')),
        signature,
      ),
    ).toBe(false);
    for (const bad of ['', signature.slice(0, -1), 'sha1=' + 'a'.repeat(40)])
      expect(verifyMetaWebhookSignature(secret, raw, bad)).toBe(false);
    expect(verifyMetaWebhookSignature(undefined, raw, signature)).toBe(false);
  });
});
