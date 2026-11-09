import { z } from 'zod';
import type { InteractiveAction } from './messaging-provider.js';

export const WHATSAPP_LIST_MAX_ROWS = 10;

const connectionFreeButtonSchema = z.object({
  id: z.string().min(1).max(256),
  title: z.string().min(1).max(20),
});
export const interactiveMessageContentSchema = z.object({
  action: z.discriminatedUnion('type', [
    z.object({
      buttons: z.array(connectionFreeButtonSchema).min(1).max(3),
      type: z.literal('BUTTONS'),
    }),
    z
      .object({
        buttonText: z.string().min(1).max(20),
        sections: z
          .array(
            z.object({
              rows: z
                .array(
                  z.object({
                    description: z.string().min(1).max(72).optional(),
                    id: z.string().min(1).max(200),
                    title: z.string().min(1).max(24),
                  }),
                )
                .min(1)
                .max(WHATSAPP_LIST_MAX_ROWS),
              title: z.string().min(1).max(24).optional(),
            }),
          )
          .min(1)
          .max(10),
        type: z.literal('LIST'),
      })
      .superRefine((action, context) => {
        const rowCount = action.sections.reduce(
          (total, section) => total + section.rows.length,
          0,
        );
        if (rowCount > WHATSAPP_LIST_MAX_ROWS) {
          context.addIssue({
            code: 'custom',
            message: `WhatsApp lists support at most ${String(WHATSAPP_LIST_MAX_ROWS)} rows across all sections.`,
            path: ['sections'],
          });
        }
      }),
  ]),
  body: z.string().min(1).max(1_024),
  footer: z.string().min(1).max(60).optional(),
  header: z.string().min(1).max(60).optional(),
  replyToProviderMessageId: z.string().min(1).max(1_000).optional(),
  type: z.literal('INTERACTIVE'),
});
const templateParameterSchema = z.discriminatedUnion('type', [
  z.object({ text: z.string().min(1).max(1_024), type: z.literal('TEXT') }),
  z.object({ payload: z.string().min(1).max(256), type: z.literal('PAYLOAD') }),
]);
const templateSchema = z.object({
  components: z
    .array(
      z.object({
        index: z.number().int().min(0).max(9).optional(),
        parameters: z.array(templateParameterSchema).max(20),
        subType: z.enum(['QUICK_REPLY', 'URL']).optional(),
        type: z.enum(['BODY', 'BUTTON', 'HEADER']),
      }),
    )
    .max(20)
    .optional(),
  languageCode: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
  replyToProviderMessageId: z.string().min(1).max(1_000).optional(),
  templateName: z.string().regex(/^[a-z0-9_]{1,512}$/),
  type: z.literal('TEMPLATE'),
});
const authenticationTemplateSchema = z.object({
  encryptedCode: z.string().min(1).max(4_096),
  keyVersion: z.number().int().positive(),
  languageCode: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
  templateName: z.string().regex(/^[a-z0-9_]{1,512}$/),
  type: z.literal('AUTHENTICATION_TEMPLATE'),
});
const appointmentConfirmationSchema = z.discriminatedUnion('deliveryMode', [
  z.object({
    deliveryMode: z.literal('TEXT'),
    notificationId: z.uuid(),
    type: z.literal('APPOINTMENT_CONFIRMATION'),
  }),
  z.object({
    deliveryMode: z.literal('TEMPLATE'),
    languageCode: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
    notificationId: z.uuid(),
    parameterMappings: z.array(
      z.enum([
        'PATIENT_NAME',
        'APPOINTMENT_LOCAL_DATETIME',
        'DOCTOR_NAME',
        'CLINIC_NAME',
        'BOOKING_REFERENCE',
        'PORTAL_URL',
        'TOKEN_NUMBER',
        'QUEUE_SESSION_LOCAL_RANGE',
      ]),
    ),
    templateName: z.string().regex(/^[a-z0-9_]{1,512}$/),
    type: z.literal('APPOINTMENT_CONFIRMATION'),
  }),
]);

export const textMessageContentSchema = z.object({
  previewUrl: z.boolean().optional(),
  replyToProviderMessageId: z.string().min(1).max(1_000).optional(),
  text: z.string().min(1).max(4_096),
  type: z.literal('TEXT'),
});
export const sessionMessageContentSchema = z.discriminatedUnion('type', [
  textMessageContentSchema,
  interactiveMessageContentSchema,
]);
export type SessionMessageContent = z.infer<typeof sessionMessageContentSchema>;
export function providerInteractiveAction(
  action: z.infer<typeof interactiveMessageContentSchema>['action'],
): InteractiveAction {
  if (action.type === 'BUTTONS') return action;
  return {
    buttonText: action.buttonText,
    type: 'LIST',
    sections: action.sections.map((section) => ({
      rows: section.rows.map((row) => ({
        id: row.id,
        title: row.title,
        ...(row.description === undefined
          ? {}
          : { description: row.description }),
      })),
      ...(section.title === undefined ? {} : { title: section.title }),
    })),
  };
}
export const outboundMessageContentSchema = z.discriminatedUnion('type', [
  textMessageContentSchema,
  interactiveMessageContentSchema,
  templateSchema,
  authenticationTemplateSchema,
  appointmentConfirmationSchema,
]);

export type OutboundMessageContent = z.infer<
  typeof outboundMessageContentSchema
>;
