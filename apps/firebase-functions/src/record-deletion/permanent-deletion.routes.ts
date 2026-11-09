import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { AuthRateLimiter } from '../identity/auth-rate-limiter.js';
import type { FirebasePermanentDeletion } from './purge-service.js';
export function permanentDeletionRouter(
  access: FirebaseAccessService,
  limiter: AuthRateLimiter,
  service: FirebasePermanentDeletion,
) {
  const router = Router();
  router.post(
    '/api/v1/platform/record-deletion/:resource/:id/permanent',
    async (req, res) => {
      const actor = await access.authenticate(req.headers.authorization);
      await limiter.consume('permanent-record-removal', actor.uid, 5);
      res
        .status(201)
        .json(
          await service.permanent(
            actor,
            req.params.resource,
            req.params.id,
            req.query,
            req.body,
          ),
        );
    },
  );
  router.get('/api/v1/platform/record-deletion-jobs/:id', async (req, res) => {
    res.json(
      await service.progress(
        await access.authenticate(req.headers.authorization),
        req.params.id,
      ),
    );
  });
  return router;
}
