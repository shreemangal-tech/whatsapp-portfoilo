import { describe, expect, it } from 'vitest';

import {
  outboundMessageContentSchema,
  WHATSAPP_LIST_MAX_ROWS,
} from './outbound-message.types.js';

function listWithRows(rowCount: number) {
  return {
    action: {
      buttonText: 'Choose',
      sections: [
        {
          rows: Array.from({ length: rowCount }, (_, index) => ({
            id: `choice-${String(index)}`,
            title: `Choice ${String(index + 1)}`,
          })),
        },
      ],
      type: 'LIST',
    },
    body: 'Choose one option.',
    type: 'INTERACTIVE',
  };
}

describe('outboundMessageContentSchema', () => {
  it('accepts only encrypted authentication-template codes', () => {
    expect(
      outboundMessageContentSchema.safeParse({
        encryptedCode: 'aes256gcm.iv.tag.ciphertext',
        keyVersion: 2,
        languageCode: 'en_US',
        templateName: 'portal_verification',
        type: 'AUTHENTICATION_TEMPLATE',
      }).success,
    ).toBe(true);
    expect(
      outboundMessageContentSchema.safeParse({
        code: '123456',
        languageCode: 'en_US',
        templateName: 'portal_verification',
        type: 'AUTHENTICATION_TEMPLATE',
      }).success,
    ).toBe(false);
  });

  it('accepts a WhatsApp list at the provider row limit', () => {
    expect(
      outboundMessageContentSchema.safeParse(
        listWithRows(WHATSAPP_LIST_MAX_ROWS),
      ).success,
    ).toBe(true);
  });

  it('rejects more than ten WhatsApp list rows across sections', () => {
    const message = listWithRows(WHATSAPP_LIST_MAX_ROWS);
    message.action.sections.push({
      rows: [{ id: 'extra-choice', title: 'Extra choice' }],
    });

    const result = outboundMessageContentSchema.safeParse(message);

    expect(result.success).toBe(false);
    if (result.success) throw new Error('Expected list validation to fail.');
    expect(result.error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message:
            'WhatsApp lists support at most 10 rows across all sections.',
        }),
      ]),
    );
  });
});
