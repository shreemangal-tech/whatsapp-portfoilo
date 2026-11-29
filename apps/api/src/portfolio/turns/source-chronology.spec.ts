import { describe, expect, it } from 'vitest';
import { isSourceAfterErasure } from './source-chronology.js';

const watermark = new Date('2026-11-29T08:00:00.000Z');
const at = (offset: number) => new Date(watermark.getTime() + offset);
describe('privacy source chronology', () => {
  it.each([
    { provider: 1000, arrival: -1000, visible: false },
    { provider: 1000, arrival: 0, visible: false },
    { provider: -1000, arrival: 1000, visible: false },
    { provider: 0, arrival: 1000, visible: false },
    { provider: 1000, arrival: 1000, visible: true },
    { provider: 1000, arrival: null, visible: false },
  ])(
    'requires both source and first receipt after erasure ($provider/$arrival)',
    ({ provider, arrival, visible }) => {
      const message = {
        id: 'source',
        providerMessageId: 'external',
        createdAt: at(provider),
      };
      const receipts = new Map(
        arrival === null ? [] : [[message.id, at(arrival)]],
      );
      expect(isSourceAfterErasure(message, watermark, receipts)).toBe(visible);
      expect(isSourceAfterErasure(message, null, receipts)).toBe(true);
      expect(
        isSourceAfterErasure(
          { ...message, id: 'foreign' },
          watermark,
          receipts,
        ),
      ).toBe(false);
    },
  );
  it.each(['OUTBOUND', 'internal'] as const)(
    'retains server-created %s time without borrowing inbound receipts',
    (kind) => {
      const message = {
        id: 'server',
        direction: kind === 'OUTBOUND' ? 'OUTBOUND' : 'INBOUND',
        providerMessageId:
          kind === 'OUTBOUND' ? 'acknowledged-provider-id' : null,
        createdAt: at(1),
      };
      expect(isSourceAfterErasure(message, watermark, new Map())).toBe(true);
      expect(
        isSourceAfterErasure(
          { ...message, createdAt: at(0) },
          watermark,
          new Map(),
        ),
      ).toBe(false);
    },
  );
});
