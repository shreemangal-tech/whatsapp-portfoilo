import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseOperationsService } from './operations.service.js';
import type { FirebaseMessageRecovery } from './message-recovery.service.js';
import type { FirebaseReminderRecovery } from './reminder-recovery.service.js';
import type { FirebasePayloadRetention } from './payload-retention.service.js';

export function payloadRetentionRouter(
  access: FirebaseAccessService,
  retention: FirebasePayloadRetention,
) {
  const router = Router();
  router.post('/api/v1/operations/retention/run', async (req, res) =>
    res
      .status(201)
      .json(
        await retention.run(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.body,
        ),
      ),
  );
  return router;
}

export function reminderRecoveryRouter(
  access: FirebaseAccessService,
  recovery: FirebaseReminderRecovery,
) {
  const router = Router();
  router.post('/api/v1/operations/reminders/:id/replay', async (req, res) =>
    res
      .status(201)
      .json(
        await recovery.replay(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.params.id,
          req.body,
        ),
      ),
  );
  return router;
}

export function messageRecoveryRouter(
  access: FirebaseAccessService,
  recovery: FirebaseMessageRecovery,
) {
  const router = Router();
  router.post('/api/v1/operations/messages/:id/replay', async (req, res) =>
    res
      .status(201)
      .json(
        await recovery.replay(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.params.id,
          req.body,
        ),
      ),
  );
  return router;
}

export function operationsRouter(
  access: FirebaseAccessService,
  operations: FirebaseOperationsService,
) {
  const router = Router();
  router.get('/api/v1/operations/failures', async (req, res) =>
    res.json(
      await operations.failures(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
        req.query,
      ),
    ),
  );
  router.post('/api/v1/operations/webhooks/:id/replay', async (req, res) =>
    res
      .status(201)
      .json(
        await operations.replayWebhook(
          await access.authenticate(req.headers.authorization),
          req.get('x-clinic-id') ?? '',
          req.params.id,
          req.body,
        ),
      ),
  );
  return router;
}
