import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseAnalyticsService } from './analytics.service.js';

export function analyticsRouter(
  access: FirebaseAccessService,
  service: FirebaseAnalyticsService,
) {
  const router = Router(),
    base = '/api/v1/analytics';
  for (const action of ['dashboard', 'appointments'] as const)
    router.get(base + '/' + action, async (req, res) =>
      res.json(
        await service[action](
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.query,
        ),
      ),
    );
  router.get(base + '/owner-overview', async (req, res) =>
    res.json(
      await service.ownerOverview(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
      ),
    ),
  );
  return router;
}
