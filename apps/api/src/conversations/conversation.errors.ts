import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

export function conversationAssigneeInvalid(): BadRequestException {
  return new BadRequestException({
    code: 'CONVERSATION_ASSIGNEE_INVALID',
    message: 'The selected assignee is not an active member of this clinic.',
    statusCode: 400,
  });
}

export function conversationNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'CONVERSATION_NOT_FOUND',
    message: 'The requested conversation was not found.',
    statusCode: 404,
  });
}

export function conversationModeConflict(): ConflictException {
  return new ConflictException({
    code: 'CONVERSATION_MODE_CONFLICT',
    message: 'Manual replies require the conversation to be in HUMAN mode.',
    statusCode: 409,
  });
}

export function conversationTemplateNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'CONVERSATION_TEMPLATE_NOT_FOUND',
    message: 'No ready template was found for this clinic.',
    statusCode: 404,
  });
}

export function conversationSenderForbidden(): ForbiddenException {
  return new ForbiddenException({
    code: 'CONVERSATION_SENDER_FORBIDDEN',
    message: 'You are not allowed to send messages for this clinic.',
    statusCode: 403,
  });
}

export function messagingWindowClosed(): ConflictException {
  return new ConflictException({
    code: 'MESSAGING_WINDOW_CLOSED',
    message:
      'The 24-hour WhatsApp reply window is closed. Send an approved template first.',
    statusCode: 409,
  });
}

export function whatsappConnectionUnavailable(): ConflictException {
  return new ConflictException({
    code: 'WHATSAPP_CONNECTION_UNAVAILABLE',
    message:
      'WhatsApp is not ready for this clinic. Ask a Clinic Owner to check WhatsApp setup.',
    statusCode: 409,
  });
}

export function outboundQueueUnavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'OUTBOUND_QUEUE_UNAVAILABLE',
    message: 'The manual reply was saved but could not be queued for delivery.',
    statusCode: 503,
  });
}
