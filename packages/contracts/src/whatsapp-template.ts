import { z } from 'zod';

export const templateApprovalStatusSchema = z.enum([
  'PENDING',
  'APPROVED',
  'REJECTED',
  'PAUSED',
  'DISABLED',
  'UNKNOWN',
]);

export const businessMeetingTemplatePurposeSchema = z.enum([
  'BUSINESS_MEETING_STATUS',
  'BUSINESS_MEETING_REMINDER',
]);
export const businessMeetingTemplateParameterSchema = z.enum([
  'MEETING_DATETIME',
  'MEETING_STATUS',
]);

const legacyTemplatePurposeSchema = z.enum([
  'UNASSIGNED',
  'APPOINTMENT_REMINDER',
  'APPOINTMENT_CONFIRMATION',
  'PATIENT_CONTACT',
]);

export const businessInquiryFollowUpPurpose =
  'BUSINESS_INQUIRY_FOLLOW_UP' as const;
export const businessTemplatePurposeSchema = z.enum([
  ...businessMeetingTemplatePurposeSchema.options,
  businessInquiryFollowUpPurpose,
]);

export const templatePurposeSchema = z.enum([
  ...legacyTemplatePurposeSchema.options,
  ...businessTemplatePurposeSchema.options,
]);

export const templateParameterSourceSchema = z.enum([
  'PATIENT_NAME',
  'APPOINTMENT_LOCAL_DATETIME',
  'DOCTOR_NAME',
  'CLINIC_NAME',
  'BOOKING_REFERENCE',
  'PORTAL_URL',
  'TOKEN_NUMBER',
  'QUEUE_SESSION_LOCAL_RANGE',
]);

export const messageTemplateParameterSourceSchema = z.enum([
  ...templateParameterSourceSchema.options,
  ...businessMeetingTemplateParameterSchema.options,
]);

export const messageTemplateSchema = z.object({
  approvalStatus: templateApprovalStatusSchema,
  category: z.string().nullable(),
  components: z.array(z.unknown()),
  createdAt: z.iso.datetime(),
  id: z.uuid(),
  isActive: z.boolean(),
  languageCode: z.string().min(1),
  parameterMappings: z.array(messageTemplateParameterSourceSchema).max(10),
  provider: z.string().min(1),
  providerTemplateName: z.string().min(1),
  purpose: templatePurposeSchema,
  updatedAt: z.iso.datetime(),
});

export const providerTemplateEvidenceSchema = messageTemplateSchema.pick({
  approvalStatus: true,
  category: true,
  id: true,
  isActive: true,
  languageCode: true,
  provider: true,
  providerTemplateName: true,
  purpose: true,
  updatedAt: true,
});

export const clinicMessageCapabilitiesSchema = z.object({
  appointmentConfirmationReady: z.boolean(),
  reminderReady: z.boolean(),
  staffFollowUpReady: z.boolean(),
});

export const providerMessageOptionStatusSchema = z.enum([
  'NOT_SETUP',
  'WAITING_FOR_META',
  'READY',
  'NEEDS_ATTENTION',
  'OTHER_OPTION_ACTIVE',
]);

const templateNameSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[a-z0-9_]+$/, {
    message: 'Use lowercase letters, numbers, and underscores only.',
  });

export const providerMessageOptionSchema = z.object({
  configuredTemplateId: z.uuid().nullable(),
  description: z.string().min(1),
  id: z.uuid(),
  languageCode: z.string().min(1),
  languageLabel: z.string().min(1),
  preview: z.string().min(1),
  purpose: z.enum([
    'APPOINTMENT_CONFIRMATION',
    'APPOINTMENT_REMINDER',
    'PATIENT_CONTACT',
  ]),
  status: providerMessageOptionStatusSchema,
  title: z.string().min(1),
});

export const providerMessageRefreshSchema = z.object({
  options: z.array(providerMessageOptionSchema),
  synchronizedAt: z.iso.datetime(),
  templates: z.array(providerTemplateEvidenceSchema),
});

export const createMessageTemplateSchema = z
  .object({
    bodyText: z.string().trim().min(1).max(1024),
    category: z.literal('UTILITY').default('UTILITY'),
    exampleValues: z.array(z.string().trim().min(1).max(1024)).max(10),
    footerText: z.string().trim().min(1).max(60).optional(),
    languageCode: z
      .string()
      .regex(
        /^[a-z]{2,3}(?:_[A-Z]{2})?$/,
        'Use a Meta language code such as en_US.',
      ),
    name: templateNameSchema,
    parameterMappings: z
      .array(templateParameterSourceSchema)
      .max(10)
      .default([]),
    purpose: legacyTemplatePurposeSchema.default('UNASSIGNED'),
  })
  .superRefine((value, context) => {
    const placeholders = [
      ...new Set(
        [...value.bodyText.matchAll(/\{\{(\d+)\}\}/g)].map((match) =>
          Number(match[1]),
        ),
      ),
    ].sort((left, right) => left - right);
    const hasMalformedPlaceholder = /\{\{|\}\}/.test(
      value.bodyText.replaceAll(/\{\{\d+\}\}/g, ''),
    );
    if (
      hasMalformedPlaceholder ||
      placeholders.some((position, index) => position !== index + 1)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Placeholders must be consecutive: {{1}}, {{2}}, and so on.',
        path: ['bodyText'],
      });
    }
    if (placeholders.length !== value.exampleValues.length) {
      context.addIssue({
        code: 'custom',
        message: 'Provide one example value for every body placeholder.',
        path: ['exampleValues'],
      });
    }
    if (
      value.purpose === 'APPOINTMENT_REMINDER' &&
      (placeholders.length === 0 ||
        placeholders.length !== value.parameterMappings.length ||
        value.parameterMappings.some((mapping) =>
          ['PORTAL_URL', 'TOKEN_NUMBER', 'QUEUE_SESSION_LOCAL_RANGE'].includes(
            mapping,
          ),
        ))
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'Automatic reminders need one appointment-data mapping for every placeholder.',
        path: ['parameterMappings'],
      });
    }
    if (
      value.purpose === 'APPOINTMENT_CONFIRMATION' &&
      (placeholders.length === 0 ||
        placeholders.length !== value.parameterMappings.length ||
        !value.parameterMappings.includes('PORTAL_URL'))
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'Appointment confirmations need one mapping per placeholder and must include the secure portal URL.',
        path: ['parameterMappings'],
      });
    }
    if (
      value.purpose === 'PATIENT_CONTACT' &&
      (placeholders.length > 0 || value.parameterMappings.length > 0)
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'Patient-contact templates must be a fixed message without appointment placeholders.',
        path: ['parameterMappings'],
      });
    }
    if (value.purpose === 'UNASSIGNED' && value.parameterMappings.length > 0) {
      context.addIssue({
        code: 'custom',
        message: 'Data mappings require an automatic reminder purpose.',
        path: ['parameterMappings'],
      });
    }
  });

export const updateMessageTemplateSchema = z
  .object({
    isActive: z.boolean().optional(),
    parameterMappings: z
      .array(messageTemplateParameterSourceSchema)
      .max(10)
      .optional(),
    purpose: templatePurposeSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one template setting is required.',
  })
  .refine(
    (value) =>
      value.parameterMappings === undefined ||
      value.parameterMappings.length === 0 ||
      value.purpose === undefined ||
      value.purpose === 'APPOINTMENT_REMINDER' ||
      value.purpose === 'APPOINTMENT_CONFIRMATION' ||
      businessMeetingTemplatePurposeSchema.safeParse(value.purpose).success,
    {
      message: 'Only automatic reminders can use appointment-data mappings.',
      path: ['parameterMappings'],
    },
  )
  .refine(
    (value) =>
      value.purpose !== 'PATIENT_CONTACT' ||
      value.parameterMappings === undefined ||
      value.parameterMappings.length === 0,
    {
      message:
        'Patient-contact templates cannot use appointment-data mappings.',
      path: ['parameterMappings'],
    },
  );

export function businessMeetingTemplateMappings(
  components: unknown,
  mappings: unknown,
  purpose: z.infer<typeof businessMeetingTemplatePurposeSchema>,
) {
  const parsed = businessMeetingTemplateParameterSchema
    .array()
    .safeParse(mappings);
  const expectedLength = purpose === 'BUSINESS_MEETING_STATUS' ? 2 : 1;
  if (
    !parsed.success ||
    parsed.data.length !== expectedLength ||
    !Array.isArray(components) ||
    components.length !== 1
  )
    return null;
  const body = z
    .object({ type: z.string(), text: z.string() })
    .safeParse(components[0]);
  if (
    !body.success ||
    body.data.type.toUpperCase() !== 'BODY' ||
    /https?:|www\.|zoom\.|meet\.google|teams\.microsoft/i.test(body.data.text)
  )
    return null;

  const text = body.data.text;
  const positions = new Set(
    [...text.matchAll(/\{\{([1-9]\d*)\}\}/g)].map((match) => Number(match[1])),
  );
  if (
    /\{\{|\}\}/.test(text.replaceAll(/\{\{[1-9]\d*\}\}/g, '')) ||
    positions.size !== parsed.data.length ||
    !parsed.data.every((_, index) => positions.has(index + 1)) ||
    !parsed.data.includes('MEETING_DATETIME') ||
    (purpose === 'BUSINESS_MEETING_STATUS' &&
      !parsed.data.includes('MEETING_STATUS')) ||
    (purpose === 'BUSINESS_MEETING_REMINDER' &&
      parsed.data.includes('MEETING_STATUS'))
  )
    return null;
  return parsed.data;
}

export function businessInquiryFollowUpPreview(
  components: unknown,
  mappings: unknown,
): string | null {
  if (
    !Array.isArray(components) ||
    components.length !== 1 ||
    !Array.isArray(mappings) ||
    mappings.length !== 0
  )
    return null;
  const body = z
    .object({ type: z.string(), text: z.string().trim().min(1) })
    .safeParse(components[0]);
  if (
    !body.success ||
    body.data.type.toUpperCase() !== 'BODY' ||
    /\{\{|\}\}|https?:|www\./i.test(body.data.text)
  )
    return null;
  return body.data.text;
}

export const templateSyncResultSchema = z.object({
  disabled: z.number().int().min(0),
  synchronizedAt: z.iso.datetime(),
  templates: z.array(messageTemplateSchema),
  upserted: z.number().int().min(0),
});

export type MessageTemplate = z.infer<typeof messageTemplateSchema>;
export type ProviderTemplateEvidence = z.infer<
  typeof providerTemplateEvidenceSchema
>;
export type ClinicMessageCapabilities = z.infer<
  typeof clinicMessageCapabilitiesSchema
>;
export type ProviderMessageOption = z.infer<typeof providerMessageOptionSchema>;
export type ProviderMessageRefresh = z.infer<
  typeof providerMessageRefreshSchema
>;
export type ProviderMessageOptionStatus = z.infer<
  typeof providerMessageOptionStatusSchema
>;
export type CreateMessageTemplate = z.infer<typeof createMessageTemplateSchema>;
export type TemplatePurpose = z.infer<typeof templatePurposeSchema>;
export type TemplateParameterSource = z.infer<
  typeof templateParameterSourceSchema
>;
export type TemplateSyncResult = z.infer<typeof templateSyncResultSchema>;
export type UpdateMessageTemplate = z.infer<typeof updateMessageTemplateSchema>;
