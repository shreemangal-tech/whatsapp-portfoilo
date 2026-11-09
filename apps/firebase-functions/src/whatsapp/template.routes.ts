import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseTemplateCatalogueService } from './template-catalogue.service.js';
import type { FirebaseTemplateCompatibility } from './template-compatibility.service.js';
import { templateError } from './template-catalogue.service.js';

export function templateRouter(
  access: FirebaseAccessService,
  templates: FirebaseTemplateCatalogueService,
  compatibility?: FirebaseTemplateCompatibility,
) {
  const router = Router();
  router.get('/api/v1/whatsapp/templates/capabilities', async (req, res) =>
    res.json(
      await templates.capabilities(
        await access.authenticate(req.headers.authorization),
        req.get('x-clinic-id') ?? '',
      ),
    ),
  );
  const base = '/api/v1/platform/clinics/:clinicId/whatsapp';
  router.get<{ clinicId: string; id: string }>(
    base + '/templates',
    async (req, res) =>
      res.json(
        await templates.evidence(
          await access.authenticate(req.headers.authorization),
          req.params.clinicId,
        ),
      ),
  );
  router.get<{ clinicId: string; id: string }>(
    base + '/message-options',
    async (req, res) =>
      res.json(
        await templates.options(
          await access.authenticate(req.headers.authorization),
          req.params.clinicId,
        ),
      ),
  );
  router.post<{ clinicId: string }>(
    base + '/message-options/refresh',
    async (req, res) => {
      const actor = await access.authenticate(req.headers.authorization);
      if (!compatibility)
        throw templateError('WHATSAPP_TEMPLATE_EXECUTOR_NOT_CONFIGURED', 503);
      res
        .status(201)
        .json(
          await compatibility.refresh(actor, req.params.clinicId, req.body),
        );
    },
  );
  router.post<{ clinicId: string }>(
    base + '/message-options/refresh/async',
    async (req, res) =>
      res
        .status(202)
        .json(
          await templates.queueRefresh(
            await access.authenticate(req.headers.authorization),
            req.params.clinicId,
            req.body,
          ),
        ),
  );
  router.get<{ clinicId: string; id: string }>(
    base + '/template-operations/:id',
    async (req, res) =>
      res.json(
        await templates.status(
          await access.authenticate(req.headers.authorization),
          req.params.clinicId,
          req.params.id,
        ),
      ),
  );
  return router;
}
