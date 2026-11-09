import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseTemplateSetupService } from './template-setup.service.js';
import type { FirebaseTemplateCompatibility } from './template-compatibility.service.js';
import { templateError } from './template-catalogue.service.js';

export function templateSetupRouter(
  access: FirebaseAccessService,
  setup: FirebaseTemplateSetupService,
  compatibility?: FirebaseTemplateCompatibility,
) {
  const router = Router(),
    base = '/api/v1/platform/clinics/:clinicId/whatsapp';
  router.post<{ clinicId: string; optionId: string }>(
    base + '/message-options/:optionId/setup',
    async (req, res) => {
      const actor = await access.authenticate(req.headers.authorization);
      if (!compatibility)
        throw templateError('WHATSAPP_TEMPLATE_EXECUTOR_NOT_CONFIGURED', 503);
      res
        .status(201)
        .json(
          await compatibility.configure(
            actor,
            req.params.clinicId,
            req.params.optionId,
            req.body,
          ),
        );
    },
  );
  router.post<{ clinicId: string; optionId: string }>(
    base + '/message-options/:optionId/setup/async',
    async (req, res) =>
      res
        .status(202)
        .json(
          await setup.queue(
            await access.authenticate(req.headers.authorization),
            req.params.clinicId,
            req.params.optionId,
            req.body,
          ),
        ),
  );
  router.get<{ clinicId: string; id: string }>(
    base + '/template-setups/:id',
    async (req, res) =>
      res.json(
        await setup.review(
          await access.authenticate(req.headers.authorization),
          req.params.clinicId,
          req.params.id,
        ),
      ),
  );
  router.post<{ clinicId: string; id: string }>(
    base + '/template-setups/:id/reconcile',
    async (req, res) =>
      res.json(
        await setup.reconcile(
          await access.authenticate(req.headers.authorization),
          req.params.clinicId,
          req.params.id,
          req.body,
        ),
      ),
  );
  return router;
}
