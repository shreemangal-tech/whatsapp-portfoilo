import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseReportsService } from './reports.service.js';

export function reportsRouter(
  access: FirebaseAccessService,
  reports: FirebaseReportsService,
) {
  const router = Router();
  for (const [path, detail] of [
    ['audit', false],
    ['audit/export', true],
  ] as const)
    router.get('/api/v1/reports/' + path, async (req, res) =>
      res.json(
        await reports.audit(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.query,
          detail,
        ),
      ),
    );
  return router;
}
