import { HttpException, HttpStatus } from '@nestjs/common';

export function templateNotFound(): HttpException {
  return new HttpException(
    { code: 'WHATSAPP_TEMPLATE_NOT_FOUND', message: 'Template not found.' },
    HttpStatus.NOT_FOUND,
  );
}

export function templateSyncUnavailable(code: string): HttpException {
  const messageByCode: Record<string, string> = {
    WHATSAPP_CONNECTION_UNAVAILABLE:
      'WhatsApp is not connected for this clinic. Reconnect WhatsApp, then try again.',
    WHATSAPP_CREDENTIAL_UNAVAILABLE:
      'The saved Meta access token is expired or invalid. Reconnect WhatsApp, then try again.',
    WHATSAPP_PROVIDER_TEMPORARILY_UNAVAILABLE:
      'Meta could not check template status right now. Wait a moment and try again.',
    WHATSAPP_TEMPLATE_SYNC_REJECTED:
      'Meta rejected the template status check. Review the WhatsApp connection, then try again.',
  };
  return new HttpException(
    {
      code,
      message:
        messageByCode[code] ?? 'WhatsApp templates could not be synchronized.',
    },
    code === 'WHATSAPP_PROVIDER_TEMPORARILY_UNAVAILABLE'
      ? HttpStatus.BAD_GATEWAY
      : HttpStatus.CONFLICT,
  );
}

export function templateCreateUnavailable(
  code: string,
  providerDetails?: {
    providerCode?: string;
    providerMessage?: string;
    providerRequestId?: string;
    providerSubcode?: string;
    providerTraceId?: string;
    providerType?: string;
    providerUserMessage?: string;
    providerUserTitle?: string;
  },
): HttpException {
  const providerMessage = cleanProviderMessage(
    providerDetails?.providerMessage,
  );
  const providerUserMessage = cleanProviderMessage(
    providerDetails?.providerUserMessage,
  );
  const providerUserTitle = cleanProviderMessage(
    providerDetails?.providerUserTitle,
  );
  const messageByCode: Record<string, string> = {
    WHATSAPP_CONNECTION_UNAVAILABLE:
      'WhatsApp is not connected for this clinic. Reconnect WhatsApp, then try again.',
    WHATSAPP_CREDENTIAL_UNAVAILABLE:
      'Meta could not authorize the saved WhatsApp connection. Reconnect WhatsApp, then try again.',
    WHATSAPP_PROVIDER_TEMPORARILY_UNAVAILABLE:
      'Meta could not process the request right now. Wait a moment and try again.',
    WHATSAPP_TEMPLATE_ALREADY_EXISTS:
      'A template with this name and language already exists in Meta. Click Check status instead of submitting it again.',
    WHATSAPP_TEMPLATE_NAME_CONFLICT:
      'Meta already has a template with this name and language, but its content or category does not match this message. Rename or remove the conflicting template in WhatsApp Manager, then click Check status.',
    WHATSAPP_TEMPLATE_CREATE_REJECTED:
      providerUserMessage !== undefined
        ? `Meta rejected this template: ${providerUserMessage}`
        : providerMessage === undefined
          ? 'Meta rejected this template submission. Check the template and WhatsApp connection, then try again.'
          : `Meta rejected this template: ${providerMessage}`,
  };
  return new HttpException(
    {
      code,
      ...(providerDetails === undefined
        ? {}
        : {
            details: {
              ...(providerDetails.providerCode === undefined
                ? {}
                : { providerCode: providerDetails.providerCode }),
              ...(providerMessage === undefined ? {} : { providerMessage }),
              ...(providerDetails.providerRequestId === undefined
                ? {}
                : {
                    providerRequestId: cleanProviderId(
                      providerDetails.providerRequestId,
                    ),
                  }),
              ...(providerDetails.providerSubcode === undefined
                ? {}
                : { providerSubcode: providerDetails.providerSubcode }),
              ...(providerDetails.providerTraceId === undefined
                ? {}
                : {
                    providerTraceId: cleanProviderId(
                      providerDetails.providerTraceId,
                    ),
                  }),
              ...(providerDetails.providerType === undefined
                ? {}
                : {
                    providerType: cleanProviderId(providerDetails.providerType),
                  }),
              ...(providerUserMessage === undefined
                ? {}
                : { providerUserMessage }),
              ...(providerUserTitle === undefined ? {} : { providerUserTitle }),
            },
          }),
      message:
        messageByCode[code] ?? 'The WhatsApp template could not be created.',
    },
    code === 'WHATSAPP_PROVIDER_TEMPORARILY_UNAVAILABLE'
      ? HttpStatus.BAD_GATEWAY
      : code === 'WHATSAPP_TEMPLATE_ALREADY_EXISTS' ||
          code === 'WHATSAPP_TEMPLATE_NAME_CONFLICT'
        ? HttpStatus.CONFLICT
        : HttpStatus.UNPROCESSABLE_ENTITY,
  );
}

export function invalidTemplateSettings(issues?: unknown): HttpException {
  return new HttpException(
    {
      code: 'INVALID_WHATSAPP_TEMPLATE_SETTINGS',
      ...(issues === undefined ? {} : { details: { issues } }),
      message: 'WhatsApp template settings are invalid.',
    },
    HttpStatus.BAD_REQUEST,
  );
}

export function messageOptionNotFound(): HttpException {
  return new HttpException(
    {
      code: 'WHATSAPP_MESSAGE_OPTION_NOT_FOUND',
      message: 'This patient message option is not available.',
    },
    HttpStatus.NOT_FOUND,
  );
}

export function messageOptionPurposeAlreadySetup(): HttpException {
  return new HttpException(
    {
      code: 'WHATSAPP_MESSAGE_PURPOSE_ALREADY_SETUP',
      message:
        'A message for this use is already set up for the clinic. Refresh its status before choosing another option.',
    },
    HttpStatus.CONFLICT,
  );
}

function cleanProviderMessage(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const cleaned = value.replace(/\s+/g, ' ').trim().slice(0, 300);
  return cleaned === '' ? undefined : cleaned;
}

function cleanProviderId(value: string): string {
  return value.replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 200);
}
