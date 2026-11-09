import { Router } from 'express';
import { connectionInvalid } from './connection-records.js';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseEmbeddedSignupService } from './signup.service.js';

export function embeddedSignupRouter(
  access: FirebaseAccessService,
  signup: FirebaseEmbeddedSignupService,
) {
  const router = Router(),
    base = '/api/v1/platform/clinics/:clinicId/whatsapp';
  const clinic = (value: unknown) => {
    if (typeof value !== 'string') throw connectionInvalid();
    return value;
  };
  router.post(base + '/signup-session', async (req, res) =>
    res
      .status(201)
      .json(
        await signup.create(
          await access.authenticate(req.headers.authorization),
          clinic(req.params.clinicId),
          req.body,
        ),
      ),
  );
  router.post(base + '/complete-signup', async (req, res) =>
    res
      .status(201)
      .json(
        await signup.complete(
          await access.authenticate(req.headers.authorization),
          clinic(req.params.clinicId),
          req.body,
        ),
      ),
  );
  router.get(base + '/signup/:id', async (req, res) =>
    res.json(
      await signup.status(
        await access.authenticate(req.headers.authorization),
        clinic(req.params.clinicId),
        req.params.id,
      ),
    ),
  );
  return router;
}
