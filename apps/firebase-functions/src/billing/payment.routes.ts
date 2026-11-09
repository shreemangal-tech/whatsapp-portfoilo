import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebasePaymentService } from './payment.service.js';

export function paymentRouter(
  access: FirebaseAccessService,
  payments: FirebasePaymentService,
) {
  const router = Router();
  router.get('/api/v1/platform/payments', async (req, res) =>
    res.json(
      await payments.list(
        await access.authenticate(req.headers.authorization),
        req.query,
      ),
    ),
  );
  router.get('/api/v1/platform/payments/:paymentId', async (req, res) =>
    res.json(
      await payments.get(
        await access.authenticate(req.headers.authorization),
        req.params.paymentId,
      ),
    ),
  );
  router.post('/api/v1/platform/clinics/:clinicId/payments', async (req, res) =>
    res
      .status(201)
      .json(
        await payments.create(
          await access.authenticate(req.headers.authorization),
          req.params.clinicId,
          req.body,
          String(res.getHeader('X-Request-Id')),
        ),
      ),
  );
  return router;
}
