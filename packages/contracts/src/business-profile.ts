import { z } from 'zod';
import { timezoneSchema } from './clinic.js';

/** A single-owner business account. Internal clinic tenancy remains a compatibility detail. */
export const businessCategorySchema = z.enum([
  'EXECUTIVE',
  'CONSULTANT',
  'SALON',
  'FREELANCER',
  'STARTUP',
  'RETAIL',
  'ECOMMERCE',
  'AGENCY',
  'PROFESSIONAL',
  'EDUCATION',
  'HOSPITALITY',
  'OTHER',
]);

const publicWebsiteSchema = z
  .url()
  .max(500)
  .refine((value) => new URL(value).protocol === 'https:', {
    message: 'Website must use HTTPS.',
  });

export const businessProfileSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(160),
  ownerName: z.string().trim().min(1).max(120),
  category: businessCategorySchema,
  description: z.string().trim().max(1500),
  website: publicWebsiteSchema.nullable(),
  phone: z.string().trim().min(1).max(30).nullable(),
  email: z.email().max(254).nullable(),
  address: z.string().trim().min(1).max(300).nullable().optional(),
  timezone: timezoneSchema.optional(),
  updatedAt: z.iso.datetime(),
  assistantActive: z.boolean().optional(),
});

export const updateBusinessProfileSchema = businessProfileSchema
  .omit({ id: true, updatedAt: true, assistantActive: true })
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one business profile field.',
  });

export type BusinessCategory = z.infer<typeof businessCategorySchema>;
export type BusinessProfile = z.infer<typeof businessProfileSchema>;
export type UpdateBusinessProfile = z.infer<typeof updateBusinessProfileSchema>;
