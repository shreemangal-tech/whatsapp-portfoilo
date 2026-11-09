import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebasePatientsService } from './patients.service.js';

export function patientsRouter(
  access: FirebaseAccessService,
  patients: FirebasePatientsService,
) {
  const router = Router();
  router.get('/api/v1/patients', async (req, res) =>
    res.json(
      await patients.list(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.query,
      ),
    ),
  );
  router.post('/api/v1/patients', async (req, res) =>
    res
      .status(201)
      .json(
        await patients.create(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.body,
        ),
      ),
  );
  router.get('/api/v1/patients/:id', async (req, res) =>
    res.json(
      await patients.get(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
      ),
    ),
  );
  return router;
}
