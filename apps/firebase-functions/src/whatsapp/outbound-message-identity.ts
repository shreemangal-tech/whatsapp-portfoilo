import { sessionMessageContentSchema } from '@clinic/whatsapp';
import { z } from 'zod';
import {
  type nativeMessageSchema,
  scopedMessageKey,
} from './message-records.js';
import { outboundSender, type OutboundJob } from './outbound-records.js';
import { outboundError } from './outbound-errors.js';

export function assertOutboundMessageIdentity(
  job: OutboundJob,
  message: z.infer<typeof nativeMessageSchema>,
) {
  const sender = outboundSender(job);
  if (
    message.id !== job.id ||
    message.outboundJobId !== job.id ||
    message.clinicId !== job.clinicId ||
    message.conversationId !== job.conversationId ||
    message.connectionId !== job.connectionId ||
    message.phoneNumberId !== job.phoneNumberId ||
    message.providerAppId !== job.providerAppId ||
    message.peerE164 !== job.peerE164 ||
    message.direction !== 'OUTBOUND' ||
    message.senderType !== sender.senderType ||
    message.sentByUserId !== sender.sentByUserId ||
    message.messageType !==
      (job.content.type === 'APPOINTMENT_NOTIFICATION'
        ? job.content.deliveryMode
        : job.content.type === 'AUTHENTICATION_TEMPLATE'
          ? 'TEMPLATE'
          : job.content.type)
  )
    throw outboundError('OUTBOUND_DATA_INVALID', 503);
  if (job.origin.type === 'AUTOMATION') {
    const content = sessionMessageContentSchema.safeParse(
      message.structuredPayload,
    );
    if (
      !content.success ||
      content.data.type !== job.content.type ||
      scopedMessageKey(JSON.stringify(content.data)) !==
        job.origin.contentHash ||
      message.textBody !==
        (content.data.type === 'TEXT' ? content.data.text : content.data.body)
    )
      throw outboundError('OUTBOUND_DATA_INVALID', 503);
  }
  if (job.content.type === 'TEMPLATE') {
    const payload = z
      .strictObject({
        type: z.literal('TEMPLATE'),
        templateName: z.string(),
        languageCode: z.string(),
      })
      .safeParse(message.structuredPayload);
    if (
      !payload.success ||
      payload.data.templateName !== job.content.templateName ||
      payload.data.languageCode !== job.content.languageCode ||
      message.textBody !== null
    )
      throw outboundError('OUTBOUND_DATA_INVALID', 503);
  }
  if (job.content.type === 'AUTHENTICATION_TEMPLATE') {
    const payload = z
      .strictObject({
        type: z.literal('AUTHENTICATION_TEMPLATE'),
        challengeId: z.uuid(),
        templateName: z.string(),
        languageCode: z.string(),
      })
      .safeParse(message.structuredPayload);
    if (
      !payload.success ||
      payload.data.challengeId !== job.content.challengeId ||
      payload.data.templateName !== job.content.templateName ||
      payload.data.languageCode !== job.content.languageCode ||
      message.textBody !== null
    )
      throw outboundError('OUTBOUND_DATA_INVALID', 503);
  }
  if (job.content.type === 'APPOINTMENT_NOTIFICATION') {
    const payload = z
      .strictObject({
        type: z.literal('APPOINTMENT_NOTIFICATION'),
        notificationId: z.uuid(),
        deliveryMode: z.enum(['TEXT', 'TEMPLATE']),
      })
      .safeParse(message.structuredPayload);
    if (
      !payload.success ||
      payload.data.notificationId !== job.content.notificationId ||
      payload.data.deliveryMode !== job.content.deliveryMode ||
      message.textBody !== null
    )
      throw outboundError('OUTBOUND_DATA_INVALID', 503);
  }
}
