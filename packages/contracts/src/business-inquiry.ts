import { z } from 'zod';

export const businessInquiryStatusSchema = z.enum([
  'NEW',
  'FOLLOW_UP',
  'WON',
  'LOST',
]);

export const businessInquirySchema = z.object({
  id: z.uuid(),
  businessId: z.uuid(),
  status: businessInquiryStatusSchema,
  notes: z.string().max(2000),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const updateBusinessInquirySchema = z
  .strictObject({
    status: businessInquiryStatusSchema.optional(),
    notes: z.string().trim().max(2000).optional(),
    followUpAt: z.iso.datetime({ offset: true }).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide a status or note to update an inquiry.',
  });

export const listBusinessInquiriesQuerySchema = z
  .strictObject({
    status: businessInquiryStatusSchema.optional(),
    group: z.enum(['OPEN', 'CLOSED']).optional(),
    search: z.string().trim().min(1).max(120).optional(),
    dueOnly: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
    beforeUpdatedAt: z.iso.datetime().optional(),
    beforeId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine(
    (value) =>
      (value.beforeUpdatedAt === undefined) === (value.beforeId === undefined),
    { message: 'Provide both fields for an inquiry cursor.' },
  )
  .refine(
    (value) =>
      !(
        value.dueOnly &&
        (value.status !== undefined || value.group === 'CLOSED')
      ),
    { message: 'Due follow-ups must use the open leads group.' },
  )
  .refine((value) => !(value.status && value.group), {
    message: 'Filter by one status or one group.',
  });

export type BusinessInquiry = z.infer<typeof businessInquirySchema>;
export type UpdateBusinessInquiry = z.infer<typeof updateBusinessInquirySchema>;
