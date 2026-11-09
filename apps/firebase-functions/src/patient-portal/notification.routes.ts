import { Router } from 'express';
import { z } from 'zod';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseAppointmentNotifications } from './appointment-notifications.service.js';
import { portalError } from './portal-records.js';
import type { AuthRateLimiter } from '../identity/auth-rate-limiter.js';

export function notificationRouter(
  access: FirebaseAccessService,
  service: FirebaseAppointmentNotifications,
  limiter: AuthRateLimiter,
) {
  const router = Router();
  for (const kind of ['notification', 'send-new-link'] as const) {
    const method = kind === 'notification' ? 'get' : 'post';
    router[method]('/api/v1/appointments/:id/' + kind, async (req, res) => {
      if (!z.strictObject({}).safeParse(req.query).success)
        throw portalError('PORTAL_INPUT_INVALID', 400);
      const actor = await access.authenticate(req.headers.authorization),
        cid = req.get('x-clinic-id') ?? '';
      await limiter.consume(
        'notification.' + kind,
        actor.uid,
        kind === 'notification' ? 120 : 10,
      );
      res
        .status(kind === 'notification' ? 200 : 201)
        .json(
          kind === 'notification'
            ? await service.latestStatus(actor, cid, req.params.id)
            : await service.sendNewLink(actor, cid, req.params.id, req.body),
        );
    });
  }
  return router;
}
