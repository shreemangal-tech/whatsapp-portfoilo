import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseRecordDeletion } from './record-deletion.service.js';
export function recordDeletionRouter(
  access: FirebaseAccessService,
  service: FirebaseRecordDeletion,
) {
  const router = Router();
  for (const platform of [false, true]) {
    const base = platform
      ? '/api/v1/platform/record-deletion'
      : '/api/v1/record-deletion';
    router.get(base + '/:resource', async (req, res) =>
      res.json(
        await service.list(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.params.resource,
          req.query,
          platform,
        ),
      ),
    );
    router.get(base + '/:resource/:id/preview', async (req, res) =>
      res.json(
        await service.preview(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.params.resource,
          req.params.id,
          req.query,
          platform,
        ),
      ),
    );
    for (const action of ['archive', 'restore'] as const)
      router.post(base + '/:resource/:id/' + action, async (req, res) =>
        res
          .status(201)
          .json(
            await service.change(
              await access.authenticate(req.headers.authorization),
              req.get('x-clinic-id') ?? '',
              req.params.resource,
              req.params.id,
              action === 'restore',
              req.query,
              req.body,
              platform,
            ),
          ),
      );
  }
  return router;
}
