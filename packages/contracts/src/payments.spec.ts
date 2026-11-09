import { describe, expect, it } from 'vitest';

import {
  createOfflinePaymentSchema,
  listOfflinePaymentsQuerySchema,
  offlinePaymentSchema,
} from './payments.js';

describe('offline payment contracts', () => {
  it('accepts a valid linked offline payment', () => {
    expect(
      createOfflinePaymentSchema.parse({
        amountMinor: 250_000,
        currency: 'INR',
        method: 'UPI',
        notes: ' September renewal ',
        paidAt: '2026-09-14T10:00:00.000Z',
        periodFrom: '2026-09-01',
        periodTo: '2026-09-30',
        reference: ' UTR-123 ',
        subscriptionId: '00000000-0000-4000-8000-000000000001',
      }),
    ).toMatchObject({
      notes: 'September renewal',
      reference: 'UTR-123',
    });
  });

  it('rejects zero-value payments and inverted coverage periods', () => {
    expect(
      createOfflinePaymentSchema.safeParse({
        amountMinor: 0,
        method: 'CASH',
        paidAt: '2026-09-14T10:00:00.000Z',
        periodFrom: '2026-09-01',
        periodTo: '2026-09-30',
      }).success,
    ).toBe(false);

    expect(
      createOfflinePaymentSchema.safeParse({
        amountMinor: 100,
        method: 'CASH',
        paidAt: '2026-09-14T10:00:00.000Z',
        periodFrom: '2026-10-01',
        periodTo: '2026-09-30',
      }).success,
    ).toBe(false);
  });

  it('rejects inverted list date ranges', () => {
    expect(
      listOfflinePaymentsQuerySchema.safeParse({
        paidFrom: '2026-09-15T00:00:00.000Z',
        paidTo: '2026-09-14T00:00:00.000Z',
      }).success,
    ).toBe(false);
  });

  it('serializes linked subscription and recorder snapshots', () => {
    expect(
      offlinePaymentSchema.parse({
        amountMinor: 250_000,
        clinic: {
          id: '00000000-0000-4000-8000-000000000010',
          name: 'Clinic',
          slug: 'clinic',
        },
        createdAt: '2026-09-14T10:00:01.000Z',
        currency: 'INR',
        id: '00000000-0000-4000-8000-000000000011',
        method: 'BANK_TRANSFER',
        notes: null,
        paidAt: '2026-09-14T10:00:00.000Z',
        periodFrom: '2026-09-01',
        periodTo: '2026-09-30',
        recordedBy: {
          id: '00000000-0000-4000-8000-000000000012',
          name: 'Platform Owner',
        },
        reference: 'BANK-123',
        subscription: {
          endsAt: '2026-09-30T23:59:59.000Z',
          id: '00000000-0000-4000-8000-000000000013',
          plan: {
            code: 'GROWTH',
            id: '00000000-0000-4000-8000-000000000014',
            name: 'Growth',
          },
          startsAt: '2026-09-01T00:00:00.000Z',
          status: 'ACTIVE',
        },
      }),
    ).toMatchObject({
      currency: 'INR',
      method: 'BANK_TRANSFER',
      subscription: { status: 'ACTIVE' },
    });
  });
});
