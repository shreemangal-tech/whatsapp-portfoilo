import { z } from 'zod';
import {
  outboundMessageStatusSchema,
  templateParameterSourceSchema,
} from '@clinic/contracts';

export const notificationDescriptorSchema = z.object({
  type: z.literal('APPOINTMENT_NOTIFICATION'),
  notificationId: z.uuid(),
  deliveryMode: z.enum(['TEXT', 'TEMPLATE']),
  template: z
    .object({
      templateId: z.uuid(),
      templateName: z.string(),
      languageCode: z.string(),
      bindingHash: z.string().regex(/^[a-f0-9]{64}$/),
      factHash: z.string().regex(/^[a-f0-9]{64}$/),
      blueprintHash: z.string().regex(/^[a-f0-9]{64}$/),
      parameterMappings: z.array(templateParameterSourceSchema).max(10),
    })
    .nullable(),
});
export type NotificationDescriptor = z.infer<
  typeof notificationDescriptorSchema
>;
export const notificationDeliverySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('TEXT'), text: z.string().min(1).max(4096) }),
  z.object({
    type: z.literal('TEMPLATE'),
    templateName: z.string(),
    languageCode: z.string(),
    components: z.array(
      z.object({
        type: z.literal('BODY'),
        parameters: z.array(
          z.object({
            type: z.literal('TEXT'),
            text: z.string().min(1).max(4096),
          }),
        ),
      }),
    ),
  }),
]);

export const manualTemplateDescriptorSchema = z.object({
  type: z.literal('TEMPLATE'),
  templateId: z.uuid(),
  bindingHash: z.string().regex(/^[a-f0-9]{64}$/),
  blueprintHash: z.string().regex(/^[a-f0-9]{64}$/),
  identity: z.string().regex(/^[a-f0-9]{64}$/),
  wabaId: z.string().regex(/^\d{1,32}$/),
  templateName: z.string().regex(/^[a-z0-9_]{1,512}$/),
  languageCode: z.string().min(1).max(35),
});
export type ManualTemplateDescriptor = z.infer<
  typeof manualTemplateDescriptorSchema
>;
export const portalAuthenticationDescriptorSchema = z.object({
  type: z.literal('AUTHENTICATION_TEMPLATE'),
  challengeId: z.uuid(),
  templateId: z.uuid(),
  bindingHash: z.string().regex(/^[a-f0-9]{64}$/),
  factHash: z.string().regex(/^[a-f0-9]{64}$/),
  templateName: z.string().regex(/^[a-z0-9_]{1,512}$/),
  languageCode: z.string().min(1).max(35),
});

export const recoveryActorSchema = z.object({
  uid: z.string(),
  userId: z.uuid(),
  sessionId: z.uuid(),
  issuedAt: z.number(),
});
export const outboundJobSchema = outboundMessageStatusSchema
  .extend({
    replay: z
      .object({ sourceMessageId: z.uuid(), authorityMessageId: z.uuid() })
      .optional(),
    recoveryMessageId: z.uuid().optional(),
    authorityConnectionRevision: z.uuid().optional(),
    recoveryActor: recoveryActorSchema.optional(),
    origin: z
      .discriminatedUnion('type', [
        z.object({
          type: z.literal('STAFF'),
          purpose: z.literal('CONNECTION_TEST').optional(),
        }),
        z.object({
          type: z.literal('APPOINTMENT_NOTIFICATION'),
          notificationId: z.uuid(),
        }),
        z.object({
          type: z.literal('PORTAL_VERIFICATION'),
          challengeId: z.uuid(),
        }),
        z.object({
          type: z.literal('AUTOMATION'),
          jobId: z.string().regex(/^[a-f0-9]{64}$/),
          contentHash: z.string().regex(/^[a-f0-9]{64}$/),
          purpose: z.enum(['REPLY', 'HANDOFF']).default('REPLY'),
        }),
      ])
      .default({ type: 'STAFF' }),
    content: z
      .discriminatedUnion('type', [
        z.object({ type: z.literal('TEXT') }),
        z.object({ type: z.literal('INTERACTIVE') }),
        manualTemplateDescriptorSchema,
        portalAuthenticationDescriptorSchema,
        notificationDescriptorSchema,
      ])
      .default({ type: 'TEXT' }),
    clinicId: z.uuid(),
    connectionId: z.uuid(),
    connectionRevision: z.uuid(),
    providerAppId: z.string().regex(/^\d{1,32}$/),
    phoneNumberId: z.string(),
    peerE164: z.string(),
    automationEpoch: z.uuid().nullable(),
    actor: z
      .object({
        uid: z.string(),
        userId: z.uuid(),
        sessionId: z.uuid(),
        issuedAt: z.number(),
      })
      .nullable()
      .default(null),
    workPending: z.boolean(),
    nextAttemptAt: z.iso.datetime(),
    leaseId: z.uuid().nullable(),
    leaseUntil: z.iso.datetime().nullable(),
    providerMessageId: z.string().min(1).max(1024).nullable(),
    confirmedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .superRefine((job, context) => {
    if (
      (job.replay !== undefined &&
        (!job.recoveryActor ||
          job.replay.sourceMessageId === job.id ||
          job.replay.authorityMessageId === job.id)) ||
      (job.origin.type === 'STAFF') !== (job.actor !== null) ||
      (job.origin.type === 'STAFF' && job.content.type === 'INTERACTIVE') ||
      (job.origin.type === 'STAFF' &&
        job.origin.purpose === 'CONNECTION_TEST' &&
        job.content.type !== 'TEMPLATE') ||
      (job.origin.type === 'AUTOMATION' && job.content.type === 'TEMPLATE') ||
      (job.origin.type === 'AUTOMATION' &&
        job.origin.purpose === 'HANDOFF' &&
        job.content.type !== 'TEXT') ||
      (job.origin.type === 'PORTAL_VERIFICATION') !==
        (job.content.type === 'AUTHENTICATION_TEMPLATE') ||
      (job.origin.type === 'PORTAL_VERIFICATION' &&
        job.content.type === 'AUTHENTICATION_TEMPLATE' &&
        job.origin.challengeId !== job.content.challengeId) ||
      (job.origin.type === 'APPOINTMENT_NOTIFICATION') !==
        (job.content.type === 'APPOINTMENT_NOTIFICATION') ||
      (job.origin.type === 'APPOINTMENT_NOTIFICATION' &&
        job.content.type === 'APPOINTMENT_NOTIFICATION' &&
        (job.origin.notificationId !== job.content.notificationId ||
          (job.content.deliveryMode === 'TEXT') !==
            (job.content.template === null)))
    )
      context.addIssue({
        code: 'custom',
        message: 'The outbound authority and content do not agree.',
      });
  });
export type OutboundJob = z.infer<typeof outboundJobSchema>;
export function outboundSender(job: OutboundJob) {
  if (
    job.origin.type === 'PORTAL_VERIFICATION' ||
    job.origin.type === 'APPOINTMENT_NOTIFICATION'
  )
    return { senderType: 'SYSTEM' as const, sentByUserId: null };
  if (job.origin.type === 'AUTOMATION')
    return {
      senderType:
        job.origin.purpose === 'HANDOFF'
          ? ('SYSTEM' as const)
          : ('BOT' as const),
      sentByUserId: null,
    };
  if (!job.actor) throw new Error('OUTBOUND_DATA_INVALID');
  return { senderType: 'USER' as const, sentByUserId: job.actor.userId };
}
