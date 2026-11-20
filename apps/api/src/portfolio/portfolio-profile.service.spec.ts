import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PortfolioProfileService } from './portfolio-profile.service.js';

const objectContaining = (value: Record<string, unknown>): unknown =>
  expect.objectContaining(value) as unknown;

const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const actorUserId = 'd66c1172-46d1-42ba-a173-10407f9c44e6';
const clinic = {
  id: clinicId,
  name: 'Example Studio',
  phone: null,
  email: null,
  timezone: 'Asia/Kolkata',
  updatedAt: new Date('2026-11-10T00:00:00.000Z'),
  portfolioProfile: null,
  portfolioActivatedAt: null,
};

describe('PostgreSQL business profile', () => {
  const setup = () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      clinic: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(clinic),
        update: vi.fn().mockImplementation(({ data }: { data: object }) => ({
          ...clinic,
          ...data,
        })),
      },
      appointment: { findFirst: vi.fn().mockResolvedValue(null) },
      whatsAppConnection: {
        findUnique: vi.fn().mockResolvedValue({
          connectionStatus: 'CONNECTED',
          credentialsStatus: 'VALIDATED',
          assetsStatus: 'VALIDATED',
          callbackVerifiedAt: clinic.updatedAt,
          subscriptionStatus: 'SUBSCRIBED',
          phoneRegistrationStatus: 'REGISTERED',
        }),
      },
      portfolioMeeting: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      portfolioCalendar: {
        findUnique: vi.fn().mockResolvedValue(null),
        update: vi.fn().mockResolvedValue({}),
      },
      portfolioAssistant: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      portfolioProfile: {
        create: vi.fn().mockImplementation(({ data }: { data: object }) => ({
          ...data,
          updatedAt: clinic.updatedAt,
        })),
        upsert: vi
          .fn()
          .mockImplementation(async ({ create }: { create: object }) =>
            Promise.resolve({ ...create, updatedAt: clinic.updatedAt }),
          ),
      },
    };
    const client = {
      clinic: { findUniqueOrThrow: vi.fn().mockResolvedValue(clinic) },
      $transaction: vi.fn(
        async (callback: (transaction: typeof tx) => Promise<void>) =>
          callback(tx),
      ),
    };
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    return {
      service: new PortfolioProfileService({ client } as never, audit),
      tx,
      client,
      audit,
    };
  };

  it('activates business routing only on an explicit owner request', async () => {
    const { service, tx, audit } = setup();
    const result = await service.activate(clinicId, 'OWNER', actorUserId);
    expect(result).toMatchObject({ id: clinicId, name: 'Example Studio' });
    expect(result.assistantActive).toBe(true);
    expect(tx.clinic.update).toHaveBeenCalledWith({
      where: { id: clinicId },
      data: {
        portfolioActivatedAt: expect.any(Date) as unknown,
        businessWorkspace: true,
      },
    });
    expect(tx.portfolioProfile.create).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'BUSINESS_WORKSPACE_ACTIVATED',
        clinicId,
        actorUserId,
      }),
    );
  });

  it('preserves an existing business profile without duplicating setup', async () => {
    const { service, tx } = setup();
    tx.clinic.findUniqueOrThrow.mockResolvedValueOnce({
      ...clinic,
      portfolioActivatedAt: clinic.updatedAt,
      portfolioProfile: {
        ownerName: 'Existing Owner',
        category: 'AGENCY',
        description: 'Existing description',
        website: null,
        address: null,
        updatedAt: clinic.updatedAt,
      },
    });
    await service.activate(clinicId, 'OWNER', actorUserId);
    expect(tx.clinic.update).not.toHaveBeenCalled();
    expect(tx.portfolioProfile.create).not.toHaveBeenCalled();
  });

  it('does not switch a legacy tenant with active scheduled work', async () => {
    const { service, tx, audit } = setup();
    tx.appointment.findFirst.mockResolvedValueOnce({ id: 'legacy-booking' });
    await expect(
      service.activate(clinicId, 'OWNER', actorUserId),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.clinic.update).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('waits for the verified Meta connection before changing routing', async () => {
    const { service, tx, audit } = setup();
    tx.whatsAppConnection.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.activate(clinicId, 'OWNER', actorUserId),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.clinic.update).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('forbids non-owner business activation', async () => {
    const { service, client } = setup();
    await expect(
      service.activate(clinicId, 'STAFF', actorUserId),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('returns safe defaults for existing tenants without portfolio profile rows', async () => {
    const { service } = setup();
    const result = await service.get(clinicId, 'OWNER');
    expect(result).toMatchObject({
      id: clinicId,
      name: 'Example Studio',
      category: 'OTHER',
      website: null,
    });
  });

  it('normalizes blank legacy clinic contact values to null', async () => {
    const { service, client } = setup();
    client.clinic.findUniqueOrThrow.mockResolvedValueOnce({
      ...clinic,
      phone: '   ',
      email: '',
    });
    await expect(service.get(clinicId, 'OWNER')).resolves.toMatchObject({
      phone: null,
      email: null,
    });
  });

  it('rejects non-owner reads before querying the database', async () => {
    const { service, client } = setup();
    await expect(service.get(clinicId, 'RECEPTIONIST')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(client.clinic.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('audits the saved profile in the same transaction as the write', async () => {
    const { service, tx, audit } = setup();
    const updated = await service.patch(
      clinicId,
      'OWNER',
      {
        description: 'Design studio',
        address: 'Studio 4',
        timezone: 'Europe/London',
      },
      actorUserId,
    );
    expect(updated).toMatchObject({
      description: 'Design studio',
      address: 'Studio 4',
      timezone: 'Europe/London',
    });
    expect(audit.record).toHaveBeenCalledWith(
      tx,
      objectContaining({
        action: 'BUSINESS_PROFILE_UPDATED',
        actorUserId,
        before: objectContaining({ description: '' }),
        after: updated,
        clinicId,
      }),
    );
  });

  it('keeps clinic, profile and booking calendar in the same timezone', async () => {
    const { service, tx } = setup();
    tx.portfolioCalendar.findUnique.mockResolvedValueOnce({
      policyJson: {
        mode: 'REQUEST_ONLY',
        businessId: clinicId,
        timezone: 'Asia/Kolkata',
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 0,
        minimumNoticeMinutes: 60,
        maximumAdvanceDays: 60,
        meetingTypes: [],
        weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
          weekday,
          windows: [],
          breaks: [],
        })),
        closedDates: [],
        updatedAt: new Date().toISOString(),
      },
    });
    await service.patch(
      clinicId,
      'OWNER',
      { timezone: 'Europe/London' },
      actorUserId,
    );
    expect(tx.clinic.update).toHaveBeenCalledWith({
      where: { id: clinicId },
      data: { timezone: 'Europe/London' },
    });
    expect(tx.portfolioCalendar.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ timezone: 'Europe/London' }) as unknown,
      }),
    );
  });

  it('prevents timezone edits from moving future confirmed meetings', async () => {
    const { service, tx } = setup();
    tx.portfolioMeeting.findFirst.mockResolvedValueOnce({ id: 'scheduled' });
    await expect(
      service.patch(
        clinicId,
        'OWNER',
        {
          timezone: 'Europe/London',
        },
        actorUserId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.clinic.update).not.toHaveBeenCalled();
    expect(tx.portfolioProfile.upsert).not.toHaveBeenCalled();
  });

  it('rejects non-owner writes before opening a transaction', async () => {
    const { service, client } = setup();
    await expect(
      service.patch(clinicId, 'STAFF', { name: 'Changed' }, actorUserId),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('rejects tenant override and invalid website', async () => {
    const { service, client } = setup();
    await expect(
      service.patch(
        clinicId,
        'OWNER',
        { id: clinicId, name: 'Bad' },
        actorUserId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.patch(
        clinicId,
        'OWNER',
        { website: 'http://example.com' },
        actorUserId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('upserts profile using authenticated clinic identity only', async () => {
    const { service, tx } = setup();
    await service.patch(
      clinicId,
      'OWNER',
      { ownerName: 'Solo Owner', website: null },
      actorUserId,
    );
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.portfolioProfile.upsert).toHaveBeenCalledWith(
      objectContaining({
        where: { clinicId },
        create: objectContaining({
          clinicId,
          ownerName: 'Solo Owner',
          website: null,
        }),
      }),
    );
  });

  it('uses the new business name for first-time owner defaults', async () => {
    const { service, tx } = setup();
    await service.patch(
      clinicId,
      'OWNER',
      { name: 'New Business' },
      actorUserId,
    );
    expect(tx.portfolioProfile.upsert).toHaveBeenCalledWith(
      objectContaining({
        create: objectContaining({ ownerName: 'New Business' }),
      }),
    );
  });

  it('updates only explicitly provided shared clinic fields', async () => {
    const { service, tx } = setup();
    await service.patch(
      clinicId,
      'OWNER',
      { phone: '+919999999999' },
      actorUserId,
    );
    expect(tx.clinic.update).toHaveBeenCalledWith({
      where: { id: clinicId },
      data: { phone: '+919999999999' },
    });
  });

  it('does not overwrite unrelated clinic fields', async () => {
    const { service, tx } = setup();
    await service.patch(
      clinicId,
      'OWNER',
      { description: 'Consultation services' },
      actorUserId,
    );
    expect(tx.clinic.update).not.toHaveBeenCalled();
  });
  it('reads only the authenticated tenant profile', async () => {
    const { service, client } = setup();
    const otherClinicId = 'b66c1172-46d1-42ba-a173-10407f9c44e4';
    await service.get(otherClinicId, 'OWNER');
    expect(client.clinic.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: otherClinicId },
      include: { portfolioProfile: true },
    });
  });

  it('locks and writes only the authenticated tenant on updates', async () => {
    const { service, tx } = setup();
    const otherClinicId = 'b66c1172-46d1-42ba-a173-10407f9c44e4';
    await service.patch(
      otherClinicId,
      'OWNER',
      { description: 'Other business' },
      actorUserId,
    );
    expect(tx.clinic.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: otherClinicId },
      include: { portfolioProfile: true },
    });
    expect(tx.portfolioProfile.upsert).toHaveBeenCalledWith(
      objectContaining({
        where: { clinicId: otherClinicId },
        create: objectContaining({ clinicId: otherClinicId }),
      }),
    );
    expect(tx.clinic.update).not.toHaveBeenCalled();
  });

  it('preserves saved profile fields when patching a different field', async () => {
    const { service, tx } = setup();
    tx.clinic.findUniqueOrThrow.mockResolvedValueOnce({
      ...clinic,
      portfolioProfile: {
        updatedAt: clinic.updatedAt,
        ownerName: 'Existing Owner',
        category: 'CONSULTANT',
        description: 'Existing description',
        website: 'https://example.com',
      },
    });
    await service.patch(
      clinicId,
      'OWNER',
      { description: 'New description' },
      actorUserId,
    );
    expect(tx.portfolioProfile.upsert).toHaveBeenCalledWith(
      objectContaining({
        update: { description: 'New description' },
        create: objectContaining({
          description: 'New description',
        }),
      }),
    );
  });
  it('explicitly clears a saved website without clearing unrelated fields', async () => {
    const { service, tx } = setup();
    tx.clinic.findUniqueOrThrow.mockResolvedValueOnce({
      ...clinic,
      portfolioProfile: {
        updatedAt: clinic.updatedAt,
        ownerName: 'Existing Owner',
        category: 'CONSULTANT',
        description: 'Existing description',
        website: 'https://example.com',
      },
    });
    await service.patch(clinicId, 'OWNER', { website: null }, actorUserId);
    expect(tx.portfolioProfile.upsert).toHaveBeenCalledWith(
      objectContaining({
        update: { website: null },
        create: objectContaining({
          website: null,
        }),
      }),
    );
  });

  it('rejects empty updates and unknown properties before any database work', async () => {
    const { service, client } = setup();
    await expect(
      service.patch(clinicId, 'OWNER', {}, actorUserId),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.patch(clinicId, 'OWNER', { unexpected: 'UTC' }, actorUserId),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });
});
