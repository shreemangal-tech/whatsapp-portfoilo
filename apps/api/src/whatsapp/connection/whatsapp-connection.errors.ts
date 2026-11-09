import { ConflictException, NotFoundException } from '@nestjs/common';

export function whatsappConnectionConflict(): ConflictException {
  return new ConflictException({
    code: 'WHATSAPP_CONNECTION_CONFLICT',
    message:
      'That WhatsApp phone number is already connected to another clinic.',
  });
}

export function whatsappTestTemplateUnavailable(): NotFoundException {
  return new NotFoundException({
    code: 'WHATSAPP_TEST_TEMPLATE_UNAVAILABLE',
    message: 'Select an active, approved template from this clinic.',
  });
}
