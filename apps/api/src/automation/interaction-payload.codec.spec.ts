import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';

import { InteractionPayloadCodec } from './interaction-payload.codec.js';

describe('InteractionPayloadCodec configuration', () => {
  it('falls back to the encryption key when the optional signing secret is blank', () => {
    const codec = new InteractionPayloadCodec(
      new ConfigService({
        TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64url'),
        WHATSAPP_INTERACTION_SIGNING_SECRET: '',
      }),
    );

    const token = codec.encode({
      action: 'book',
      clinicId: '11111111-1111-4111-8111-111111111111',
      conversationId: '22222222-2222-4222-8222-222222222222',
      expiresAt: new Date('2030-01-01T00:00:00.000Z'),
    });

    expect(
      codec.decode(token, {
        clinicId: '11111111-1111-4111-8111-111111111111',
        conversationId: '22222222-2222-4222-8222-222222222222',
        now: new Date('2029-12-31T23:59:00.000Z'),
      }),
    ).toMatchObject({ action: 'book' });
  });
});
