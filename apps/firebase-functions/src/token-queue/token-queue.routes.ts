import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseTokenQueueService } from './token-queue.service.js';

export function tokenQueueRouter(
  access: FirebaseAccessService,
  queue: FirebaseTokenQueueService,
) {
  const router = Router();
  router.get('/api/v1/token-queue/availability', async (req, res) =>
    res.json(
      await queue.available(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.query,
      ),
    ),
  );
  router.post('/api/v1/token-queue/bookings', async (req, res) =>
    res
      .status(201)
      .json(
        await queue.book(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.body,
        ),
      ),
  );
  for (const [base, own] of [
    ['/api/v1/token-queue/sessions', false],
    ['/api/v1/doctor/me/queue', true],
  ] as const) {
    router.get(base, async (req, res) =>
      res.json(
        await queue.list(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.query,
          own,
        ),
      ),
    );
    router.get(`${base}/:id`, async (req, res) =>
      res.json(
        await queue.snapshot(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.params.id,
          own,
        ),
      ),
    );
    router.post(`${base}/:id/call-first`, async (req, res) =>
      res
        .status(201)
        .json(
          await queue.callFirst(
            await access.authenticate(req.headers.authorization),
            req.get('x-clinic-id') ?? '',
            req.params.id,
            own,
            req.body ?? {},
          ),
        ),
    );
    router.post(`${base}/:id/close`, async (req, res) =>
      res
        .status(201)
        .json(
          await queue.close(
            await access.authenticate(req.headers.authorization),
            req.get('x-clinic-id') ?? '',
            req.params.id,
            own,
            req.body ?? {},
          ),
        ),
    );
    for (const [path, target] of [
      ['complete-next', 'COMPLETED'],
      ['no-show-next', 'NO_SHOW'],
    ] as const)
      router.post(`${base}/:id/${path}`, async (req, res) =>
        res
          .status(201)
          .json(
            await queue.advance(
              await access.authenticate(req.headers.authorization),
              req.get('x-clinic-id') ?? '',
              req.params.id,
              req.body,
              target,
              own,
            ),
          ),
      );
  }
  return router;
}
