import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseTeamService } from './team.service.js';

export function teamRouter(
  access: FirebaseAccessService,
  team: FirebaseTeamService,
) {
  const router = Router();
  router.get('/api/v1/team', async (req, res) =>
    res.json(
      await team.list(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
      ),
    ),
  );
  router.post('/api/v1/team', async (req, res) =>
    res
      .status(201)
      .json(
        await team.create(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.body,
        ),
      ),
  );
  router.patch('/api/v1/team/:id', async (req, res) =>
    res.json(
      await team.update(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
        req.body,
      ),
    ),
  );
  router.delete('/api/v1/team/:id', async (req, res) =>
    res.json(
      await team.update(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
        { status: 'DISABLED' },
      ),
    ),
  );
  router.get('/api/v1/team/:id/permissions', async (req, res) =>
    res.json(
      await team.permissions(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
      ),
    ),
  );
  router.put('/api/v1/team/:id/permissions', async (req, res) =>
    res.json(
      await team.replacePermissions(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
        req.body,
      ),
    ),
  );
  router.post('/api/v1/team/:id/reset-password', async (req, res) =>
    res
      .status(201)
      .json(
        await team.resetPassword(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.params.id,
          req.body,
        ),
      ),
  );
  return router;
}
