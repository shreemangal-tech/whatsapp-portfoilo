import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseScheduleService } from './schedule.service.js';
import type { FirebaseAvailabilityService } from './availability.service.js';

export function schedulingRouter(
  access: FirebaseAccessService,
  schedules: FirebaseScheduleService,
  availability: FirebaseAvailabilityService,
) {
  const router = Router();
  router.get('/api/v1/doctors/:doctorId/schedule', async (req, res) =>
    res.json(
      await schedules.get(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.doctorId,
      ),
    ),
  );
  router.put('/api/v1/doctors/:doctorId/schedule', async (req, res) =>
    res.json(
      await schedules.replace(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.doctorId,
        req.body,
      ),
    ),
  );
  router.post('/api/v1/doctors/:doctorId/exceptions', async (req, res) =>
    res
      .status(201)
      .json(
        await schedules.createException(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.params.doctorId,
          req.body,
        ),
      ),
  );
  router.delete(
    '/api/v1/doctors/:doctorId/exceptions/:exceptionId',
    async (req, res) => {
      await schedules.deleteException(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.doctorId,
        req.params.exceptionId,
      );
      res.sendStatus(204);
    },
  );
  router.get('/api/v1/doctor/me', async (req, res) =>
    res.json(
      await schedules.ownProfile(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
      ),
    ),
  );
  router.get('/api/v1/doctor/me/schedule', async (req, res) =>
    res.json(
      await schedules.get(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
      ),
    ),
  );
  router.put('/api/v1/doctor/me/schedule', async (req, res) =>
    res.json(
      await schedules.replace(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        undefined,
        req.body,
      ),
    ),
  );
  router.post('/api/v1/doctor/me/exceptions', async (req, res) =>
    res
      .status(201)
      .json(
        await schedules.createException(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          undefined,
          req.body,
        ),
      ),
  );
  router.delete(
    '/api/v1/doctor/me/exceptions/:exceptionId',
    async (req, res) => {
      await schedules.deleteException(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        undefined,
        req.params.exceptionId,
      );
      res.sendStatus(204);
    },
  );
  router.get('/api/v1/availability', async (req, res) =>
    res.json(
      await availability.get(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.query,
      ),
    ),
  );
  router.get('/api/v1/availability/earliest', async (req, res) =>
    res.json(
      await availability.earliest(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.query,
      ),
    ),
  );
  return router;
}
