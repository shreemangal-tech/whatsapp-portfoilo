import { Injectable } from '@nestjs/common';
import { customerServiceWindowClosed } from '@clinic/whatsapp';

import type { OutboundMessageContent } from './outbound-message.types.js';

export class MessagingWindowClosedError extends Error {
  readonly code = 'MESSAGING_WINDOW_CLOSED';

  constructor() {
    super(
      'An approved template is required outside the customer-service window.',
    );
    this.name = 'MessagingWindowClosedError';
  }
}

@Injectable()
export class WhatsAppMessagingPolicy {
  assertCanSend(
    content: OutboundMessageContent,
    lastInboundAt: Date | null,
    now = new Date(),
  ): void {
    if (
      content.type === 'TEMPLATE' ||
      content.type === 'AUTHENTICATION_TEMPLATE' ||
      (content.type === 'APPOINTMENT_CONFIRMATION' &&
        content.deliveryMode === 'TEMPLATE')
    )
      return;
    if (customerServiceWindowClosed(lastInboundAt, now)) {
      throw new MessagingWindowClosedError();
    }
  }
}
