import { describe, expect, it } from 'vitest';
import {
  inboundInboxText,
  inboundMessageType,
  nextDeliveryStatus,
} from '@clinic/whatsapp';
import {
  createConversationContext,
  parseConversationContext,
} from '@clinic/contracts';

describe('shared SQL/native message projection rules', () => {
  it('does not downgrade read/delivered after delayed failures or sends', () => {
    for (const incoming of ['SENT', 'FAILED', 'DELIVERED', 'READ'] as const) {
      expect(nextDeliveryStatus('READ', incoming)).toBe('READ');
      expect(nextDeliveryStatus('DELIVERED', incoming)).toBe(
        incoming === 'READ' ? 'READ' : 'DELIVERED',
      );
    }
    expect(nextDeliveryStatus('FAILED', 'SENT')).toBe('FAILED');
    expect(nextDeliveryStatus('FAILED', 'DELIVERED')).toBe('DELIVERED');
    expect(nextDeliveryStatus('QUEUED', 'FAILED')).toBe('FAILED');
  });
  it('preserves interactive and media summaries without inventing message content', () => {
    expect(
      inboundMessageType({
        type: 'BUTTON_REPLY',
        id: 'opaque-id',
        title: 'Book appointment',
      }),
    ).toBe('INTERACTIVE');
    expect(
      inboundInboxText({
        type: 'BUTTON_REPLY',
        id: 'opaque-id',
        title: 'Book appointment',
      }),
    ).toBe('Selected: Book appointment');
    expect(
      inboundInboxText({
        type: 'DOCUMENT',
        mediaId: 'media-id',
        filename: 'attachment.pdf',
      }),
    ).toBe('attachment.pdf');
    expect(inboundInboxText({ type: 'IMAGE', mediaId: 'media-id' })).toBeNull();
    expect(
      inboundInboxText({ type: 'UNSUPPORTED', providerType: 'sticker' }),
    ).toBeNull();
  });
  it('shares the existing deterministic initial context and legacy fallback', () => {
    const now = new Date('2026-10-18T12:00:00Z'),
      context = createConversationContext(now);
    expect(parseConversationContext({}, now)).toEqual(context);
    expect(context.bookingDraft.doctorId).toBeNull();
    expect(context.bookingDraft.quotedFeeMinor).toBeNull();
    expect(parseConversationContext(context, now)).toEqual(context);
  });
});
