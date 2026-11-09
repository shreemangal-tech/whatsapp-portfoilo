import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseConversationControlService } from './conversation-control.service.js';

export function conversationControlRouter(
  access: FirebaseAccessService,
  controls: FirebaseConversationControlService,
) {
  const router = Router();
  for (const [suffix, mode] of [
    ['handoff', 'HUMAN'],
    ['resume-bot', 'BOT'],
  ] as const)
    router.post(`/api/v1/conversations/:id/${suffix}`, async (req, res) =>
      res
        .status(201)
        .json(
          await controls.changeMode(
            await access.authenticate(req.headers.authorization),
            req.get('x-clinic-id') ?? '',
            req.params.id,
            mode,
            req.body,
          ),
        ),
    );
  return router;
}
