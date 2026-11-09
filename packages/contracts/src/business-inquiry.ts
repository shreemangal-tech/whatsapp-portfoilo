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
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide a status or note to update an inquiry.',
  });

export const listBusinessInquiriesQuerySchema = z.strictObject({
  status: businessInquiryStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type BusinessInquiry = z.infer<typeof businessInquirySchema>;
export type UpdateBusinessInquiry = z.infer<typeof updateBusinessInquirySchema>;
