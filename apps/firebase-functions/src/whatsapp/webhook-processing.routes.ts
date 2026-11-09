import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseWebhookProcessor } from './webhook-processor.service.js';

export function webhookProcessingRouter(
  access: FirebaseAccessService,
  processor: FirebaseWebhookProcessor,
) {
  const router = Router(),
    base = '/api/v1/whatsapp/webhook-events/:id';
  router.get(base, async (req, res) =>
    res.json(
      await processor.status(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
      ),
    ),
  );
  router.post(base + '/retry', async (req, res) =>
    res.json(
      await processor.retry(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
        req.body,
      ),
    ),
  );
  return router;
}
