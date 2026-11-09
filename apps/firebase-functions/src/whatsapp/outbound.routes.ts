import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseOutboundService } from './outbound.service.js';

export function outboundRouter(
  access: FirebaseAccessService,
  outbound: FirebaseOutboundService,
) {
  const router = Router();
  router.get('/api/v1/conversations/:id/templates', async (req, res) =>
    res.json(
      await outbound.manualTemplates(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
      ),
    ),
  );
  router.post('/api/v1/conversations/:id/template-messages', async (req, res) =>
    res
      .status(201)
      .json(
        await outbound.queueTemplate(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.params.id,
          req.body,
          req.get('idempotency-key'),
        ),
      ),
  );
  router.post('/api/v1/conversations/:id/messages', async (req, res) =>
    res
      .status(201)
      .json(
        await outbound.queueManual(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.params.id,
          req.body,
          req.get('idempotency-key'),
        ),
      ),
  );
  router.get('/api/v1/whatsapp/outbound-messages/:id', async (req, res) =>
    res.json(
      await outbound.status(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
      ),
    ),
  );
  return router;
}
