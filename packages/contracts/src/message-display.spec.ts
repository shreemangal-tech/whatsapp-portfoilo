import { describe, expect, it } from 'vitest';

import { conversationMessageText } from './message-display.js';

describe('conversation message display text', () => {
  it('uses persisted text when available', () => {
    expect(
      conversationMessageText({
        messageType: 'TEXT',
        structuredPayload: { text: 'Ignored', type: 'TEXT' },
        textBody: 'Hello',
      }),
    ).toBe('Hello');
  });

  it('renders inbound interactive selections from normalized payloads', () => {
    expect(
      conversationMessageText({
        messageType: 'INTERACTIVE',
        structuredPayload: {
          id: 'signed-provider-payload',
          title: 'Book Appointment',
          type: 'LIST_REPLY',
        },
        textBody: null,
      }),
    ).toBe('Selected: Book Appointment');
  });

  it('renders outbound interactive body text without exposing action IDs', () => {
    expect(
      conversationMessageText({
        messageType: 'INTERACTIVE',
        structuredPayload: {
          action: {
            buttons: [{ id: 'secret-action-id', title: 'Book' }],
            type: 'BUTTONS',
          },
          body: 'How can we help you?',
          type: 'INTERACTIVE',
        },
        textBody: null,
      }),
    ).toBe('How can we help you?');
  });

  it('shows the persisted Meta template name and language in the Inbox', () => {
    expect(
      conversationMessageText({
        messageType: 'TEMPLATE',
        structuredPayload: {
          languageCode: 'en_US',
          templateName: 'patient_contact',
          type: 'TEMPLATE',
        },
        textBody: null,
      }),
    ).toBe('Template: patient_contact · en_US');
  });

  it('returns null for an unknown safe fallback', () => {
    expect(
      conversationMessageText({
        messageType: 'UNSUPPORTED',
        structuredPayload: { providerType: 'contacts', type: 'UNSUPPORTED' },
        textBody: null,
      }),
    ).toBeNull();
  });
});
