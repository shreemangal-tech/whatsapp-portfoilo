import { z } from 'zod';
export const whatsappSignupStatusSchema = z.object({
  id: z.uuid(),
  status: z.enum([
    'OPEN',
    'EXCHANGING',
    'TOKEN_STORED',
    'VALIDATING',
    'STAGED',
    'REGISTERING',
    'SUBSCRIBING',
    'SUCCEEDED',
    'FAILED',
    'EXCHANGE_UNCERTAIN',
    'SUPERSEDED',
  ]),
  failureCode: z.string().nullable(),
  connectionId: z.uuid().nullable(),
  operationId: z.uuid().nullable(),
  expiresAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  retryable: z.boolean(),
});
export type WhatsappSignupStatus = z.infer<typeof whatsappSignupStatusSchema>;
