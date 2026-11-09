import { describe, expect, it } from 'vitest';
import {
  businessInquirySchema,
  listBusinessInquiriesQuerySchema,
  updateBusinessInquirySchema,
} from './business-inquiry.js';

const inquiry = {
  id: 'bb00314c-72c5-46fd-9d6b-8d28f9bb512a',
  businessId: 'bb00314c-72c5-46fd-9d6b-8d28f9bb512b',
  status: 'NEW',
  notes: '',
  createdAt: '2026-11-09T09:00:00.000Z',
  updatedAt: '2026-11-09T09:00:00.000Z',
};

describe('owner-managed WhatsApp inquiry contract', () => {
  it('accepts a tenant-scoped inquiry', () => {
    expect(businessInquirySchema.parse(inquiry).status).toBe('NEW');
  });

  it('rejects unsupported statuses and unexpected writable fields', () => {
    expect(
      updateBusinessInquirySchema.safeParse({ status: 'AI_RESOLVED' }).success,
    ).toBe(false);
    expect(
      updateBusinessInquirySchema.safeParse({ ownerId: 'other' }).success,
    ).toBe(false);
    expect(updateBusinessInquirySchema.safeParse({}).success).toBe(false);
  });

  it('bounds notes and list sizes', () => {
    expect(
      updateBusinessInquirySchema.safeParse({ notes: 'a'.repeat(2001) })
        .success,
    ).toBe(false);
    expect(listBusinessInquiriesQuerySchema.parse({ limit: '30' }).limit).toBe(
      30,
    );
    expect(
      listBusinessInquiriesQuerySchema.safeParse({ limit: '101' }).success,
    ).toBe(false);
  });
});
