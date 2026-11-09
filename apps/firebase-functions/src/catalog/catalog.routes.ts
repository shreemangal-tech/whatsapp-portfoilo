import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseCatalogService } from './catalog.service.js';

export function catalogRouter(
  access: FirebaseAccessService,
  catalog: FirebaseCatalogService,
) {
  const router = Router();
  router.get('/api/v1/specializations', async (req, res) =>
    res.json(
      await catalog.specializations(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
      ),
    ),
  );
  router.get('/api/v1/doctors', async (req, res) =>
    res.json(
      await catalog.listDoctors(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
      ),
    ),
  );
  router.get('/api/v1/doctors/:id', async (req, res) =>
    res.json(
      await catalog.getDoctor(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
      ),
    ),
  );
  router.post('/api/v1/doctors', async (req, res) =>
    res
      .status(201)
      .json(
        await catalog.createDoctor(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.body,
        ),
      ),
  );
  router.patch('/api/v1/doctors/:id', async (req, res) =>
    res.json(
      await catalog.updateDoctor(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
        req.body,
      ),
    ),
  );
  router.delete('/api/v1/doctors/:id', async (req, res) =>
    res.json(
      await catalog.updateDoctor(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
        { isActive: false },
        true,
      ),
    ),
  );
  router.put('/api/v1/doctors/:id/services', async (req, res) =>
    res.json(
      await catalog.replaceDoctorServices(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
        req.body,
      ),
    ),
  );
  router.patch('/api/v1/doctors/:id/booking-mode', async (req, res) =>
    res.json(
      await catalog.bookingMode(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
        req.body,
      ),
    ),
  );
  router.get('/api/v1/services', async (req, res) =>
    res.json(
      await catalog.listServices(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
      ),
    ),
  );
  router.post('/api/v1/services', async (req, res) =>
    res
      .status(201)
      .json(
        await catalog.createService(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.body,
        ),
      ),
  );
  router.patch('/api/v1/services/:id', async (req, res) =>
    res.json(
      await catalog.updateService(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
        req.body,
      ),
    ),
  );
  router.delete('/api/v1/services/:id', async (req, res) =>
    res.json(
      await catalog.updateService(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
        { isActive: false },
        true,
      ),
    ),
  );
  router.put('/api/v1/services/:id/doctors', async (req, res) =>
    res.json(
      await catalog.replaceServiceDoctors(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
        req.body,
      ),
    ),
  );
  return router;
}
