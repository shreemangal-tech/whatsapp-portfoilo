import { describe, expect, it, vi } from 'vitest';
import { businessBookingPolicySchema } from '@clinic/contracts';
import {
  availabilityStillValid,
  closestOpenSlots,
  diagnoseRequestedTime,
} from './turn-availability.js';

describe('Live calendar evidence', () => {
  it('keeps an offered choice valid when unrelated slots change', () => {
    expect(availabilityStillValid(['a', 'b'], ['a', 'c'], ['a'])).toBe(true);
  });
  it('rejects any lost or invented offered choice', () => {
    expect(availabilityStillValid(['a', 'b'], ['a'], ['a', 'b'])).toBe(false);
    expect(availabilityStillValid(['a'], ['b'], ['b'])).toBe(false);
  });
  it('retains the full snapshot check for claims without displayed offers', () => {
    expect(availabilityStillValid([], ['a'], [])).toBe(false);
    expect(availabilityStillValid(['a'], ['a'], [])).toBe(true);
  });
});

describe('Requested local calendar time diagnosis', () => {
  const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
  const meetingTypeId = '9c67d993-332d-465d-85ae-9494e96bc983';
  const contactId = 'd8d68d8d-2a48-4f92-a36e-a71628a26061';
  const phone = '+919999999999';
  const now = new Date('2026-12-01T00:00:00Z');
  const date = '2026-12-02';
  const policy = businessBookingPolicySchema.parse({
    businessId: clinicId,
    mode: 'OWNER_APPROVAL',
    timezone: 'Asia/Kolkata',
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
    minimumNoticeMinutes: 0,
    maximumAdvanceDays: 60,
    meetingTypes: [
      {
        id: meetingTypeId,
        name: 'Consultation',
        durationMinutes: 30,
        active: true,
      },
    ],
    weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      windows: [{ startMinute: 540, endMinute: 1080 }],
      breaks: [],
    })),
    closedDates: [],
    updatedAt: now.toISOString(),
  });
  const request = {
    segmentId: 'read',
    meetingTypeId,
    date,
    preferredTime: '13:00',
  };
  const slots = [
    '2026-12-02T05:30:00.000Z',
    '2026-12-02T07:15:00.000Z',
    '2026-12-02T07:45:00.000Z',
    '2026-12-02T08:00:00.000Z',
  ];
  function setup() {
    return {
      patient: {
        findFirst: vi.fn().mockResolvedValue({ whatsappE164: phone }),
      },
      portfolioMeeting: { findFirst: vi.fn().mockResolvedValue(null) },
    };
  }
  it('ranks genuine nearby choices by local time, not UTC strings', () => {
    expect(closestOpenSlots(slots, policy.timezone, '13:00')).toEqual([
      slots[1],
      slots[2],
      slots[3],
    ]);
  });
  it('identifies the exact available slot without creating a reservation', async () => {
    const tx = setup();
    const exact = '2026-12-02T07:30:00.000Z';
    const result = await diagnoseRequestedTime(
      tx as never,
      clinicId,
      contactId,
      policy,
      request,
      [...slots, exact],
      now,
    );
    expect(result).toMatchObject({
      available: true,
      reason: 'AVAILABLE',
      matchingStartsAt: exact,
    });
    expect(tx.portfolioMeeting.findFirst).not.toHaveBeenCalled();
  });
  it('identifies an existing appointment for this contact', async () => {
    const tx = setup();
    tx.portfolioMeeting.findFirst.mockResolvedValueOnce({ status: 'PENDING' });
    expect(
      await diagnoseRequestedTime(
        tx as never,
        clinicId,
        contactId,
        policy,
        request,
        slots,
        now,
      ),
    ).toMatchObject({
      available: false,
      reason: 'ALREADY_BOOKED_BY_THIS_CUSTOMER',
      existingStatus: 'PENDING',
    });
    expect(tx.portfolioMeeting.findFirst).toHaveBeenCalledWith({
      where: {
        clinicId,
        customerPhone: phone,
        startsAt: new Date('2026-12-02T07:30:00Z'),
        status: { in: ['CONFIRMED', 'PENDING'] },
      },
      select: { status: true },
    });
  });
  it('offers alternatives for another reservation without returning their data', async () => {
    const tx = setup();
    tx.portfolioMeeting.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ customerPhone: '+918888888888' });
    const result = await diagnoseRequestedTime(
      tx as never,
      clinicId,
      contactId,
      policy,
      request,
      slots,
      now,
    );
    expect(result).toMatchObject({
      reason: 'ALREADY_BOOKED_BY_OTHER',
      closestStartsAt: [slots[1], slots[2], slots[3]],
    });
    expect(JSON.stringify(result)).not.toContain('+918888888888');
  });
  it.each([
    ['08:00', 'OUTSIDE_HOURS'],
    ['13:10', 'NOT_ON_SLOT_GRID'],
  ])(
    'diagnoses %s without inventing a booking conflict',
    async (preferredTime, reason) => {
      const tx = setup();
      expect(
        await diagnoseRequestedTime(
          tx as never,
          clinicId,
          contactId,
          policy,
          { ...request, preferredTime },
          slots,
          now,
        ),
      ).toMatchObject({ available: false, reason });
      expect(tx.portfolioMeeting.findFirst).not.toHaveBeenCalled();
    },
  );
  it('distinguishes a closed date and a past time', async () => {
    const tx = setup();
    expect(
      await diagnoseRequestedTime(
        tx as never,
        clinicId,
        contactId,
        { ...policy, closedDates: [date] },
        request,
        [],
        now,
      ),
    ).toMatchObject({ reason: 'CLOSED_DAY' });
    expect(
      await diagnoseRequestedTime(
        tx as never,
        clinicId,
        contactId,
        policy,
        request,
        [],
        new Date('2026-12-03T00:00:00Z'),
      ),
    ).toMatchObject({ reason: 'PAST_OR_NOTICE_WINDOW' });
  });
});
