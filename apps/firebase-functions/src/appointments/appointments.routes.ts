import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseAppointmentsService } from './appointments.service.js';

export function appointmentsRouter(
  access: FirebaseAccessService,
  appointments: FirebaseAppointmentsService,
) {
  const router = Router();
  router.get('/api/v1/doctor/me/appointments', async (req, res) =>
    res.json(
      await appointments.listOwn(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.query,
      ),
    ),
  );
  router.post(
    '/api/v1/doctor/me/appointments/:id/transition',
    async (req, res) =>
      res
        .status(201)
        .json(
          await appointments.transitionOwn(
            await access.authenticate(req.headers.authorization),
            req.get('x-clinic-id') ?? '',
            req.params.id,
            req.body,
          ),
        ),
  );
  router.get('/api/v1/appointments', async (req, res) =>
    res.json(
      await appointments.list(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.query,
      ),
    ),
  );
  router.post('/api/v1/appointments', async (req, res) =>
    res
      .status(201)
      .json(
        await appointments.create(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.body,
        ),
      ),
  );
  router.get('/api/v1/appointments/:id', async (req, res) =>
    res.json(
      await appointments.get(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
      ),
    ),
  );
  router.post('/api/v1/appointments/:id/reschedule', async (req, res) =>
    res
      .status(201)
      .json(
        await appointments.reschedule(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.params.id,
          req.body,
        ),
      ),
  );
  router.post('/api/v1/appointments/:id/cancel', async (req, res) =>
    res
      .status(201)
      .json(
        await appointments.cancel(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.params.id,
          req.body,
        ),
      ),
  );
  for (const [path, target] of [
    ['confirm', 'CONFIRMED'],
    ['complete', 'COMPLETED'],
    ['no-show', 'NO_SHOW'],
  ] as const)
    router.post(`/api/v1/appointments/:id/${path}`, async (req, res) =>
      res
        .status(201)
        .json(
          await appointments.transition(
            await access.authenticate(req.headers.authorization),
            req.get('x-clinic-id') ?? '',
            req.params.id,
            target,
            req.body ?? {},
          ),
        ),
    );
  return router;
}
