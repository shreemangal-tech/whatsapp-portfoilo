import { Router } from 'express';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseBusinessInquiryService } from './business-inquiry.service.js';

export function businessInquiryRouter(
  access: FirebaseAccessService,
  inquiries: FirebaseBusinessInquiryService,
) {
  const router = Router();
  router.get('/api/v1/business/inquiries', async (request, response) => {
    response.json(
      await inquiries.list(
        await access.authenticate(request.headers.authorization),
        request.get('x-clinic-id') ?? '',
        request.query,
      ),
    );
  });
  router.get('/api/v1/business/inquiries/:id', async (request, response) => {
    response.json(
      await inquiries.get(
        await access.authenticate(request.headers.authorization),
        request.get('x-clinic-id') ?? '',
        request.params.id,
      ),
    );
  });
  router.patch('/api/v1/business/inquiries/:id', async (request, response) => {
    response.json(
      await inquiries.update(
        await access.authenticate(request.headers.authorization),
        request.get('x-clinic-id') ?? '',
        request.params.id,
        request.body,
      ),
    );
  });
  return router;
}
