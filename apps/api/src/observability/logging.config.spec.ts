import pino from 'pino';
import { describe, expect, it } from 'vitest';

import { createLogRedaction } from './logging.config.js';

describe('structured logging redaction', () => {
  it('redacts credentials, cookies, webhook tokens, and request URLs', () => {
    let output = '';
    const logger = pino(
      { redact: createLogRedaction() },
      { write: (value: string) => (output += value) },
    );
    logger.info({
      accessToken: 'top-level-secret',
      pin: '619305',
      registrationPinCiphertext: 'encrypted-pin-secret',
      req: {
        body: {
          accessToken: 'provider-secret',
          password: 'deletion-current-password-secret',
          code: '092781',
          portalToken: 'appointment-link-secret',
          verifyToken: 'webhook-secret',
          pin: '731904',
          registrationPin: '284106',
        },
        headers: {
          authorization: 'Bearer access-secret',
          cookie: 'refresh=refresh-secret',
          'x-portal-csrf': 'portal-csrf-secret',
          'x-hub-signature-256': 'signature-secret',
          'x-platform-bootstrap-token': 'bootstrap-secret',
        },
        query: { 'hub.verify_token': 'query-secret' },
        url: '/webhooks/whatsapp?hub.verify_token=query-secret',
      },
    });

    for (const secret of [
      'top-level-secret',
      '619305',
      'encrypted-pin-secret',
      'provider-secret',
      'deletion-current-password-secret',
      'appointment-link-secret',
      'webhook-secret',
      'access-secret',
      'refresh-secret',
      'signature-secret',
      'bootstrap-secret',
      'query-secret',
      '731904',
      '284106',
      '092781',
      'portal-csrf-secret',
    ]) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain('[REDACTED]');
  });
});
