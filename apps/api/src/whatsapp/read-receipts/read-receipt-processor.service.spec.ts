import { describe, expect, it, vi } from 'vitest';
import { ReadReceiptProcessor } from './read-receipt-processor.service.js';

const data = {
  clinicId: 'tenant',
  whatsappConnectionId: 'connection',
  providerMessageId: 'message',
};
function fixture(mode: 'BOT' | 'HUMAN', business = true) {
  const findFirst = vi.fn().mockResolvedValue({
    conversation: {
      mode,
      handoffRequestedAt: mode === 'HUMAN' ? new Date() : null,
      takenOverAt: mode === 'HUMAN' ? new Date() : null,
      patient: { deletedAt: null },
      clinic: {
        businessWorkspace: business,
        portfolioActivatedAt: business ? new Date() : null,
        deletedAt: null,
      },
    },
  });
  const markRead = vi.fn().mockResolvedValue(undefined);
  const database = {
    client: {
      whatsAppConnection: {
        findFirst: vi.fn().mockResolvedValue({
          phoneNumberId: 'channel',
          accessTokenCiphertext: 'fixture',
          tokenKeyVersion: 1,
        }),
      },
      message: { findFirst },
    },
  };
  return {
    findFirst,
    markRead,
    service: new ReadReceiptProcessor(
      database as never,
      { decrypt: () => 'test-only-token' } as never,
      { markRead } as never,
    ),
  };
}
describe('Read receipt takeover protection', () => {
  it('retains the existing BOT path and scopes the inbound to the same channel', async () => {
    const f = fixture('BOT');
    await f.service.process(data);
    expect(f.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          clinicId: data.clinicId,
          providerMessageId: data.providerMessageId,
          direction: 'INBOUND',
          conversation: { whatsappPhoneNumberId: 'channel' },
        },
      }),
    );
    expect(f.markRead).toHaveBeenCalledOnce();
  });
  it('suppresses stale queued read jobs when an owner has taken over', async () => {
    const f = fixture('HUMAN');
    await f.service.process(data);
    expect(f.markRead).not.toHaveBeenCalled();
  });
  it('does not acknowledge an unknown or cross-channel message', async () => {
    const f = fixture('BOT');
    f.findFirst.mockResolvedValueOnce(null);
    await f.service.process(data);
    expect(f.markRead).not.toHaveBeenCalled();
  });
  it('preserves clinic legacy mode behavior', async () => {
    const f = fixture('HUMAN', false);
    await f.service.process(data);
    expect(f.markRead).toHaveBeenCalledOnce();
  });
});
