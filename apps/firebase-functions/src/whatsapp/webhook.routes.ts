import { Router, raw, type Request } from 'express';
import { connectionError } from './connection-records.js';
import type { FirebaseWhatsAppWebhookService } from './webhook.service.js';

export function whatsAppWebhookRouter(
  webhooks: FirebaseWhatsAppWebhookService,
) {
  const router = Router(),
    path = '/webhooks/whatsapp';
  router.get(path, async (req, res) =>
    res
      .type('text/plain')
      .send(
        await webhooks.verify(
          req.query['hub.mode'],
          req.query['hub.verify_token'],
          req.query['hub.challenge'],
        ),
      ),
  );
  router.post(
    path,
    (req, _res, next) => {
      if (
        !req.is('application/json') ||
        (req.headers['content-encoding'] !== undefined &&
          req.headers['content-encoding'] !== 'identity')
      ) {
        next(
          connectionError(
            415,
            'UNSUPPORTED_WEBHOOK_ENCODING',
            'The webhook requires uncompressed JSON.',
          ),
        );
        return;
      }
      next();
    },
    raw({ type: () => true, limit: '256kb', inflate: false }),
    async (req, res) => {
      const received =
        (req as Request & { rawBody?: unknown }).rawBody ??
        (req.body as unknown);
      res.json(await webhooks.ingest(received, req.get('x-hub-signature-256')));
    },
  );
  return router;
}
