import { describe, expect, it } from 'vitest';

import {
  MessagingWindowClosedError,
  WhatsAppMessagingPolicy,
} from './messaging-policy.service.js';

const now = new Date('2026-08-07T22:00:00.000Z');

describe('WhatsAppMessagingPolicy', () => {
  const policy = new WhatsAppMessagingPolicy();

  it('allows free-form and interactive messages within 24 hours', () => {
    expect(() => {
      policy.assertCanSend(
        { text: 'Hello', type: 'TEXT' },
        new Date('2026-08-06T22:00:00.000Z'),
        now,
      );
    }).not.toThrow();
  });

  it('requires an open window for appointment text but permits template delivery', () => {
    const notificationId = '00000000-0000-4000-8000-000000000001';
    expect(() => {
      policy.assertCanSend(
        {
          type: 'APPOINTMENT_CONFIRMATION',
          deliveryMode: 'TEXT',
          notificationId,
        },
        null,
        now,
      );
    }).toThrow(MessagingWindowClosedError);
    expect(() => {
      policy.assertCanSend(
        {
          type: 'APPOINTMENT_CONFIRMATION',
          deliveryMode: 'TEMPLATE',
          notificationId,
          languageCode: 'en_US',
          templateName: 'appointment_confirmation',
          parameterMappings: [],
        },
        null,
        now,
      );
    }).not.toThrow();
  });

  it('requires an approved-template path outside the service window', () => {
    expect(() => {
      policy.assertCanSend(
        { text: 'Hello', type: 'TEXT' },
        new Date('2026-08-06T21:59:59.999Z'),
        now,
      );
    }).toThrow(MessagingWindowClosedError);
    expect(() => {
      policy.assertCanSend(
        {
          languageCode: 'en_US',
          templateName: 'appointment_reminder',
          type: 'TEMPLATE',
        },
        null,
        now,
      );
    }).not.toThrow();
  });
});
