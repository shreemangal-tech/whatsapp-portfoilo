import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseTenancyService } from '../identity/tenancy.service.js';
import type { FirebasePlanService } from './plan.service.js';
import type { FirebaseSubscriptionService } from './subscription.service.js';

export interface BillingRouteDependencies {
  access: FirebaseAccessService;
  tenancy: FirebaseTenancyService;
  plans: FirebasePlanService;
  subscriptions: FirebaseSubscriptionService;
}
export function billingRouter(deps: BillingRouteDependencies) {
  const router = Router();
  router.get('/api/v1/tenancy/memberships', async (req, res) =>
    res.json(
      await deps.tenancy.memberships(
        await deps.access.authenticate(req.headers.authorization),
      ),
    ),
  );
  router.get('/api/v1/tenancy/context', async (req, res) =>
    res.json(
      await deps.tenancy.context(
        await deps.access.authenticate(req.headers.authorization),
        req.get('x-clinic-id'),
      ),
    ),
  );
  router.get('/api/v1/platform/plans', async (req, res) =>
    res.json(
      await deps.plans.list(
        await deps.access.authenticate(req.headers.authorization),
      ),
    ),
  );
  router.post('/api/v1/platform/plans', async (req, res) =>
    res
      .status(201)
      .json(
        await deps.plans.create(
          await deps.access.authenticate(req.headers.authorization),
          req.body,
        ),
      ),
  );
  router.patch('/api/v1/platform/plans/:planId', async (req, res) =>
    res.json(
      await deps.plans.update(
        await deps.access.authenticate(req.headers.authorization),
        req.params.planId,
        req.body,
      ),
    ),
  );
  router.post('/api/v1/platform/plans/:planId/archive', async (req, res) =>
    res
      .status(201)
      .json(
        await deps.plans.archive(
          await deps.access.authenticate(req.headers.authorization),
          req.params.planId,
        ),
      ),
  );
  router.get('/api/v1/platform/subscriptions', async (req, res) =>
    res.json(
      await deps.subscriptions.list(
        await deps.access.authenticate(req.headers.authorization),
      ),
    ),
  );
  router.get(
    '/api/v1/platform/clinics/:clinicId/subscription',
    async (req, res) =>
      res.json(
        await deps.subscriptions.get(
          await deps.access.authenticate(req.headers.authorization),
          req.params.clinicId,
        ),
      ),
  );
  router.post(
    '/api/v1/platform/clinics/:clinicId/subscription',
    async (req, res) =>
      res
        .status(201)
        .json(
          await deps.subscriptions.create(
            await deps.access.authenticate(req.headers.authorization),
            req.params.clinicId,
            req.body,
          ),
        ),
  );
  router.patch(
    '/api/v1/platform/clinics/:clinicId/subscription',
    async (req, res) =>
      res.json(
        await deps.subscriptions.update(
          await deps.access.authenticate(req.headers.authorization),
          req.params.clinicId,
          req.body,
        ),
      ),
  );
  return router;
}
