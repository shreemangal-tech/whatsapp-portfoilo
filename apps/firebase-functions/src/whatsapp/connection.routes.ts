import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseWhatsAppConnectionService } from './connection.service.js';
import type { FirebaseWhatsAppOperationsService } from './operations.service.js';
import { connectionError } from './connection-records.js';
import type { FirebaseOutboundService } from './outbound.service.js';

export function whatsAppConnectionRouter(
  access: FirebaseAccessService,
  service: FirebaseWhatsAppConnectionService,
  operations?: FirebaseWhatsAppOperationsService,
  outbound?: FirebaseOutboundService,
) {
  const router = Router(),
    base = '/api/v1/whatsapp/connection';
  router.post(base + '/test', async (req, res) => {
    const actor = await access.authenticate(req.headers.authorization);
    if (!outbound)
      throw connectionError(
        503,
        'WHATSAPP_PROVIDER_NOT_CONFIGURED',
        'WhatsApp test sending is not configured.',
      );
    res
      .status(201)
      .json(
        await outbound.queueConnectionTest(
          actor,
          req.get('x-clinic-id') ?? '',
          req.body,
          req.get('idempotency-key'),
        ),
      );
  });
  const worker = () => {
    if (!operations)
      throw connectionError(
        503,
        'WHATSAPP_PROVIDER_NOT_CONFIGURED',
        'WhatsApp operation services are not configured.',
      );
    return operations;
  };
  router.post(base + '/subscribe', async (req, res) => {
    const actor = await access.authenticate(req.headers.authorization);
    res
      .status(201)
      .json(
        await worker().subscribe(actor, req.get('x-clinic-id') ?? '', req.body),
      );
  });
  router.delete(base, async (req, res) => {
    const actor = await access.authenticate(req.headers.authorization);
    res.json(
      await worker().disconnect(actor, req.get('x-clinic-id') ?? '', req.body),
    );
  });
  router.get(base + '/operations/:id', async (req, res) => {
    const actor = await access.authenticate(req.headers.authorization);
    res.json(
      await worker().status(actor, req.get('x-clinic-id') ?? '', req.params.id),
    );
  });
  router.get(base, async (req, res) =>
    res.json(
      await service.get(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
      ),
    ),
  );
  router.post(base, async (req, res) =>
    res
      .status(201)
      .json(
        await service.save(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.body,
        ),
      ),
  );
  for (const [suffix, method] of [
    ['validate', 'validate'],
    ['access-token', 'updateAccessToken'],
    ['rotate-credentials', 'rotate'],
  ] as const)
    router.post(`${base}/${suffix}`, async (req, res) =>
      res
        .status(201)
        .json(
          await service[method](
            await access.authenticate(req.headers.authorization),
            req.get('x-clinic-id') ?? '',
            req.body,
          ),
        ),
    );
  return router;
}
