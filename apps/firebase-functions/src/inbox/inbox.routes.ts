import { Router } from 'express';
import { z } from 'zod';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { AuthRateLimiter } from '../identity/auth-rate-limiter.js';
import type { FirebaseInboxService } from './inbox.service.js';
import type { FirebaseInboxLiveService } from './inbox-live.service.js';
import { inboxInvalid } from './inbox-reader.js';

export function inboxRouter(
  access: FirebaseAccessService,
  inbox: FirebaseInboxService,
  live: FirebaseInboxLiveService,
  limiter: AuthRateLimiter,
) {
  const router = Router();
  router.get('/api/v1/conversations', async (req, res) => {
    res.json(
      await inbox.list(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.query,
      ),
    );
  });
  router.get('/api/v1/conversations/events', async (req, res) => {
    if (!z.strictObject({}).safeParse(req.query).success) throw inboxInvalid();
    const actor = await access.authenticate(req.headers.authorization),
      clinicId = req.get('x-clinic-id') ?? '';
    await limiter.consume('inbox-live', `${actor.uid}/${clinicId}`, 5);
    await live.stream(actor, clinicId, req.headers.authorization, res);
  });
  router.get('/api/v1/conversations/assignees', async (req, res) => {
    if (!z.strictObject({}).safeParse(req.query).success) throw inboxInvalid();
    res.json(
      await inbox.assignees(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
      ),
    );
  });
  router.get('/api/v1/conversations/:id', async (req, res) => {
    if (!z.strictObject({}).safeParse(req.query).success) throw inboxInvalid();
    res.json(
      await inbox.get(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
      ),
    );
  });
  router.get('/api/v1/conversations/:id/messages', async (req, res) => {
    res.json(
      await inbox.messages(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.params.id,
        req.query,
      ),
    );
  });
  for (const action of ['assign', 'read'] as const)
    router.post(`/api/v1/conversations/:id/${action}`, async (req, res) => {
      if (!z.strictObject({}).safeParse(req.query).success)
        throw inboxInvalid();
      res
        .status(201)
        .json(
          await inbox.mutate(
            await access.authenticate(req.headers.authorization),
            req.get('x-clinic-id') ?? '',
            req.params.id,
            action,
            req.body,
          ),
        );
    });
  return router;
}
