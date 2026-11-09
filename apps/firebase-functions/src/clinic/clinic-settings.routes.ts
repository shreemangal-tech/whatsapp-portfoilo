import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseClinicSettingsService } from './clinic-settings.service.js';

export function clinicSettingsRouter(
  access: FirebaseAccessService,
  settings: FirebaseClinicSettingsService,
) {
  const router = Router();
  router.get('/api/v1/clinics/current', async (req, res) =>
    res.json(
      await settings.get(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
      ),
    ),
  );
  router.patch('/api/v1/clinics/current', async (req, res) =>
    res.json(
      await settings.update(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.body,
      ),
    ),
  );
  router.put('/api/v1/clinics/current/opening-hours', async (req, res) =>
    res.json(
      await settings.replaceHours(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.body,
      ),
    ),
  );
  return router;
}
