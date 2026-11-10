import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PortfolioInquiryService } from './portfolio-inquiry.service.js';

const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const id = 'b66c1172-46d1-42ba-a173-10407f9c44e4';
const setup = () => {
  const client = {
    portfolioInquiry: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      upsert: vi.fn().mockResolvedValue({ id }),
    },
  };
  return { service: new PortfolioInquiryService({ client } as never), client };
};
describe('Phase 5 PostgreSQL inquiries (tests written, not run)', () => {
  it('always filters list by authenticated tenant', async () => {
    const { service, client } = setup();
    await service.list(clinicId, { limit: '20' });
    expect(client.portfolioInquiry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clinicId }, take: 20 }),
    );
  });
  it('scopes detail lookups by tenant and ID', async () => {
    const { service, client } = setup();
    await expect(service.get(clinicId, id)).rejects.toBeInstanceOf(NotFoundException);
    expect(client.portfolioInquiry.findFirst).toHaveBeenCalledWith({ where: { clinicId, id } });
  });
  it('rejects staff updates before database access', async () => {
    const { service, client } = setup();
    await expect(service.update(clinicId, 'STAFF', id, { status: 'WON' }))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(client.portfolioInquiry.updateMany).not.toHaveBeenCalled();
  });
  it('uses tenant-scoped atomic update', async () => {
    const { service, client } = setup();
    await expect(service.update(clinicId, 'OWNER', id, { status: 'FOLLOW_UP' }))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(client.portfolioInquiry.updateMany).toHaveBeenCalledWith({
      where: { clinicId, id }, data: { status: 'FOLLOW_UP' },
    });
  });
  it('upserts one customer lead without resetting owner status or notes', async () => {
    const { service, client } = setup();
    await service.recordInbound(clinicId, {
      customerPhone: '+919999999999', subject: 'Consultation',
      sourceMessageId: 'wamid.12345678',
    });
    expect(client.portfolioInquiry.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clinicId_customerPhone: { clinicId, customerPhone: '+919999999999' } },
        update: expect.not.objectContaining({ status: expect.anything(), notes: expect.anything() }),
      }),
    );
  });
  it('rejects caller-supplied tenant identity in inbound data', async () => {
    const { service, client } = setup();
    await expect(service.recordInbound(clinicId, {
      clinicId: id, customerPhone: '+919999999999', subject: 'Hello',
      sourceMessageId: 'wamid.12345678',
    })).rejects.toThrow();
    expect(client.portfolioInquiry.upsert).not.toHaveBeenCalled();
  });
});
