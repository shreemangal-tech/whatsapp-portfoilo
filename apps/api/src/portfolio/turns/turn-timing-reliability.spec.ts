import { describe, expect, it, vi } from 'vitest';
import { hasNewerCommittedReply } from './turn-reply-order.js';
import {
  defaultDeferredAcknowledgement,
  mediaDeferredAcknowledgement,
  deferredAcknowledgementPolicy,
  deferredAcknowledgementSchema,
} from './turn-deferred-acknowledgement.js';
import { unansweredPreviousInboundId } from './turn-model-context.js';

const scope = {
  clinicId: 'a66c1172-46d1-42ba-a173-10407f9c44e3',
  conversationId: 'a66c1172-46d1-42ba-a173-10407f9c44e4',
  contactId: 'a66c1172-46d1-42ba-a173-10407f9c44e5',
};
const turnId = 'a66c1172-46d1-42ba-a173-10407f9c44e6';

describe('V2 timing and recovery policies', () => {
  it.each([true, false])(
    'uses the scoped committed-reply order result: %s',
    async (stale) => {
      const query = vi.fn().mockResolvedValue([{ stale }]);
      await expect(
        hasNewerCommittedReply({ $queryRaw: query } as never, scope, turnId),
      ).resolves.toBe(stale);
      const [sql, ...values] = query.mock.calls[0] as [
        TemplateStringsArray,
        ...unknown[],
      ];
      expect(sql.join('')).toContain("t.status IN ('COMMITTED', 'COMPLETED')");
      expect(sql.join('')).toContain(
        '(COALESCE(receipt.received_at, m.created_at), m.id) > (l.received_at, l.id)',
      );
      expect(values).toEqual(
        expect.arrayContaining([
          scope.clinicId,
          scope.conversationId,
          scope.contactId,
          turnId,
        ]),
      );
    },
  );

  const fixture = () => ({
    conversationTurnInput: { findFirst: vi.fn().mockResolvedValue(null) },
    portfolioTurnEnvelope: { findFirst: vi.fn().mockResolvedValue(null) },
    conversation: {
      findFirst: vi.fn().mockResolvedValue({
        automationRevision: 1,
        lastInboundAt: new Date(),
        patient: { memoryEpoch: 2 },
      }),
    },
    portfolioAutomationRuntime: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ engineVersion: 2, phase: 'ACTIVE' }),
    },
    portfolioAssistant: {
      findUnique: vi.fn().mockResolvedValue({
        aiEnabled: true,
        recoveryEnabled: true,
        recoveryVersion: 1,
        recoveryText: defaultDeferredAcknowledgement,
        recoveryApprovedAt: new Date(),
        updatedAt: new Date(),
      }),
    },
  });

  it('provides a bounded owner-approved operational acknowledgement', async () => {
    const policy = await deferredAcknowledgementPolicy(
      fixture() as never,
      scope,
    );
    expect(policy?.text).toBe(defaultDeferredAcknowledgement);
    expect(
      deferredAcknowledgementSchema.safeParse({
        provenance: 'PORTFOLIO_DEFERRED_ACKNOWLEDGEMENT',
        turnId,
        messageId: scope.contactId,
        ...policy,
      }).success,
    ).toBe(true);
  });

  it('uses approved tenant wording and rejects a disabled assistant', async () => {
    const tx = fixture();
    tx.portfolioAssistant.findUnique.mockResolvedValue({
      aiEnabled: true,
      recoveryEnabled: true,
      recoveryVersion: 1,
      recoveryText: 'Thank you for your message.',
      recoveryApprovedAt: new Date(),
      updatedAt: new Date(),
    });
    expect(
      (await deferredAcknowledgementPolicy(tx as never, scope))?.text,
    ).toBe('Thank you for your message.');
    tx.portfolioAssistant.findUnique.mockResolvedValue({ aiEnabled: false });
    await expect(
      deferredAcknowledgementPolicy(tx as never, scope),
    ).resolves.toBeNull();
  });

  it('sends a default acknowledgement when optional custom recovery is disabled', async () => {
    const tx = fixture();
    tx.portfolioAssistant.findUnique.mockResolvedValue({
      aiEnabled: true,
      recoveryEnabled: false,
      recoveryVersion: 0,
      recoveryText: null,
      recoveryApprovedAt: null,
      updatedAt: new Date(),
    });
    await expect(
      deferredAcknowledgementPolicy(tx as never, scope),
    ).resolves.toMatchObject({ text: defaultDeferredAcknowledgement });
  });

  it('provides a truthful media receipt without claiming to understand the attachment', async () => {
    const tx = fixture();
    tx.conversationTurnInput.findFirst.mockResolvedValue({
      messageId: scope.contactId,
    });
    await expect(
      deferredAcknowledgementPolicy(tx as never, scope, {
        turnId,
        checkCooldown: true,
      }),
    ).resolves.toMatchObject({ text: mediaDeferredAcknowledgement });
  });

  it('suppresses recent default acknowledgements only while staging', async () => {
    const tx = fixture();
    tx.portfolioTurnEnvelope.findFirst.mockResolvedValue({ messageId: turnId });
    await expect(
      deferredAcknowledgementPolicy(tx as never, scope, {
        checkCooldown: true,
      }),
    ).resolves.toBeNull();
    await expect(
      deferredAcknowledgementPolicy(tx as never, scope),
    ).resolves.toMatchObject({ text: defaultDeferredAcknowledgement });
  });

  it('does not acknowledge a paused runtime or expired WhatsApp window', async () => {
    const tx = fixture();
    tx.portfolioAutomationRuntime.findUnique.mockResolvedValue({
      engineVersion: 2,
      phase: 'PAUSED',
    });
    await expect(
      deferredAcknowledgementPolicy(tx as never, scope),
    ).resolves.toBeNull();
    tx.portfolioAutomationRuntime.findUnique.mockResolvedValue({
      engineVersion: 2,
      phase: 'ACTIVE',
    });
    tx.conversation.findFirst.mockResolvedValue({
      lastInboundAt: new Date(Date.now() - 25 * 3600000),
    });
    await expect(
      deferredAcknowledgementPolicy(tx as never, scope),
    ).resolves.toBeNull();
  });

  it('provides the unanswered booking source when What happen ? arrives', () => {
    const dialogue = [
      { id: 'booking', direction: 'INBOUND', text: 'Tommorow at 1 pm' },
    ];
    expect(unansweredPreviousInboundId(dialogue)).toBe('booking');
    const receipt = {
      id: 'receipt',
      direction: 'OUTBOUND',
      deferredAcknowledgement: true,
    };
    expect(unansweredPreviousInboundId([...dialogue, receipt])).toBe('booking');
    expect(
      unansweredPreviousInboundId([
        ...dialogue,
        { id: 'reply', direction: 'OUTBOUND' },
        receipt,
      ]),
    ).toBeNull();
    expect(unansweredPreviousInboundId([])).toBeNull();
  });
});
