import { z } from 'zod';

export const whatsappOperationSchema = z.object({
  id: z.uuid(),
  kind: z.enum(['REGISTER', 'SUBSCRIBE', 'DISCONNECT']),
  status: z.enum([
    'PENDING',
    'DISPATCHING',
    'CONFIRMED',
    'SUCCEEDED',
    'FAILED',
    'UNCERTAIN',
  ]),
  attempts: z.number().int().nonnegative(),
  retryable: z.boolean(),
  failureCode: z.string().nullable(),
  nextAttemptAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type WhatsappOperation = z.infer<typeof whatsappOperationSchema>;
