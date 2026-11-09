import { describe, expect, it } from 'vitest';

import { manualReplyWindow } from './reply-window';

describe('manual WhatsApp reply window', () => {
  const now = new Date('2026-08-09T12:00:00.000Z');

  it('allows a reply for 24 hours after the latest inbound message', () => {
    expect(manualReplyWindow('2026-08-08T13:00:00.000Z', now)).toEqual({
      allowed: true,
      expiresAt: '2026-08-09T13:00:00.000Z',
    });
  });

  it('blocks free-form replies outside the window', () => {
    expect(manualReplyWindow('2026-08-08T11:59:59.000Z', now).allowed).toBe(
      false,
    );
  });

  it('blocks replies when no valid inbound timestamp exists', () => {
    expect(manualReplyWindow(null, now)).toEqual({
      allowed: false,
      expiresAt: null,
    });
    expect(manualReplyWindow('invalid', now)).toEqual({
      allowed: false,
      expiresAt: null,
    });
  });
});
