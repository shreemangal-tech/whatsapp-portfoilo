import { z } from 'zod';

export const responseObligationQuerySchema = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    before: z.iso.datetime({ offset: true }).optional(),
    beforeId: z.uuid().optional(),
  })
  .refine((value) => Boolean(value.before) === Boolean(value.beforeId), {
    message: 'Both pagination references are required.',
  });
export const responseObligationSchema = z.strictObject({
  id: z.uuid(),
  sourceTurnId: z.uuid(),
  sourceSpanId: z.string().min(1),
  sourceMessageId: z.uuid(),
  startUtf16: z.number().int().nonnegative(),
  endUtf16: z.number().int().nonnegative(),
  kind: z.string().min(1),
  state: z.enum([
    'OPEN',
    'PLANNED',
    'DISPATCHED',
    'RESOLVED',
    'CAPTURED_FOR_OWNER',
    'DELIVERY_FAILED_NEEDS_RECOVERY',
    'SUPERSEDED',
  ]),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ResponseObligation = z.infer<typeof responseObligationSchema>;

export const resolveResponseObligationSchema = z.strictObject({
  messageId: z.uuid(),
  confirmsRequestAnswered: z.literal(true),
});

export const resolvedResponseObligationSchema = z.strictObject({
  id: z.uuid(),
  state: z.literal('RESOLVED'),
});
