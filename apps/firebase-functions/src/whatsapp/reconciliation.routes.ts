import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseWhatsAppOperationsService } from './operations.service.js';
import { connectionInvalid } from './connection-records.js';

export function whatsAppReconciliationRouter(
  access: FirebaseAccessService,
  operations: FirebaseWhatsAppOperationsService,
) {
  const router = Router(),
    base = '/api/v1/platform/clinics/:clinicId/whatsapp/operations/:id';
  const clinic = (value: unknown) => {
    if (typeof value !== 'string') throw connectionInvalid();
    return value;
  };
  router.get(base, async (req, res) =>
    res.json(
      await operations.review(
        await access.authenticate(req.headers.authorization),
        clinic(req.params.clinicId),
        req.params.id,
      ),
    ),
  );
  router.post(base + '/reconcile', async (req, res) =>
    res.json(
      await operations.reconcile(
        await access.authenticate(req.headers.authorization),
        clinic(req.params.clinicId),
        req.params.id,
        req.body,
      ),
    ),
  );
  return router;
}
