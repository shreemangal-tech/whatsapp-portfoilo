import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseBusinessProfileService } from './business-profile.service.js';

export function businessProfileRouter(
  access: FirebaseAccessService,
  profile: FirebaseBusinessProfileService,
) {
  const router = Router();

  router.get('/api/v1/business/current', async (request, response) => {
    const actor = await access.authenticate(request.headers.authorization);
    response.json(await profile.get(actor, request.get('x-clinic-id') ?? ''));
  });

  router.patch('/api/v1/business/current', async (request, response) => {
    const actor = await access.authenticate(request.headers.authorization);
    response.json(
      await profile.update(
        actor,
        request.get('x-clinic-id') ?? '',
        request.body,
      ),
    );
  });

  return router;
}
