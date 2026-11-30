import { describe, expect, it } from 'vitest';
import {
  closestPreferredSlots,
  filterPreferredSlots,
  parseBookingPreference,
  formatBookingPreference,
  isAffirmativeBookingReply,
  isFutureBookingPreference,
  isNaturalBookingRequest,
} from './portfolio-booking-preference.js';
import {
  bookingDatePrompt,
  formatFriendlyIsoDate,
  portfolioSlotList,
  selectedMeetingTypePrompt,
} from './portfolio-booking-conversation.js';

describe('Portfolio booking preferences', () => {
  const now = new Date('2026-11-17T20:00:00.000Z');

  it('preserves explicit before/after windows and afternoon baje', () => {
    expect(
      parseBookingPreference('tomorrow after 5pm', now, 'Asia/Kolkata'),
    ).toEqual({ date: '2026-11-19', from: 1020, until: 1440 });
    expect(
      parseBookingPreference('tomorrow before 3pm', now, 'Asia/Kolkata'),
    ).toEqual({ date: '2026-11-19', from: 0, until: 900 });
    expect(
      parseBookingPreference('tomorrow dopahar 3 baje', now, 'Asia/Kolkata'),
    ).toEqual({ date: '2026-11-19', from: 900, until: 901 });
  });

  it('retains broad time windows and rejects elapsed same-day requests', () => {
    expect(
      formatBookingPreference({ date: '2026-11-18', from: 720, until: 1020 }),
    ).toBe('2026-11-18 12:00–17:00');
    expect(
      formatBookingPreference({ date: '2026-11-18', from: 900, until: 901 }),
    ).toBe('2026-11-18 15:00');
    expect(
      isFutureBookingPreference(
        { date: '2026-11-17', from: 900, until: 901 },
        now,
        'UTC',
      ),
    ).toBe(false);
    expect(
      isFutureBookingPreference(
        { date: '2026-11-17', from: 1260, until: 1261 },
        now,
        'UTC',
      ),
    ).toBe(true);
    expect(
      isFutureBookingPreference(
        { date: '2026-11-17', from: 1020, until: 1440 },
        now,
        'UTC',
      ),
    ).toBe(true);
  });

  it('interprets tomorrow relative to the business timezone', () => {
    expect(
      parseBookingPreference('tomorrow evening', now, 'Asia/Kolkata'),
    ).toEqual({ date: '2026-11-19', from: 1020, until: 1440 });
    expect(
      parseBookingPreference('tomorrow evening', now, 'America/New_York'),
    ).toEqual({ date: '2026-11-18', from: 1020, until: 1440 });
  });

  it.each(['Tommorow at 3 PM', 'Tommorrow at 3 PM', 'tomorow at 3 PM'])(
    'resolves %s in the business timezone',
    (message) => {
      expect(parseBookingPreference(message, now, 'Asia/Kolkata')).toEqual({
        date: '2026-11-19',
        from: 900,
        until: 901,
      });
    },
  );

  it.each(['30 nove 1 pm', '30 Nov 1 pm', 'Nove 30 at 1 pm'])(
    'keeps the requested time in %s',
    (text) => {
      expect(parseBookingPreference(text, now, 'Asia/Kolkata')).toEqual({
        date: '2026-11-30',
        from: 780,
        until: 781,
      });
    },
  );

  it('accepts explicit bookings with an affirmative lead-in', () => {
    expect(isNaturalBookingRequest('Yes I want a meeting')).toBe(true);
    expect(isNaturalBookingRequest('Yes please request a meeting')).toBe(true);
    expect(isNaturalBookingRequest('Sure I would like a meeting')).toBe(true);
    expect(isNaturalBookingRequest('Yes I want to cancel my meeting')).toBe(
      false,
    );
    expect(isNaturalBookingRequest('Yes')).toBe(false);
  });

  it('asks for clarification when kal or the meridiem is ambiguous', () => {
    expect(
      parseBookingPreference('kal 3 baje meeting chahiye', now, 'Asia/Kolkata'),
    ).toBe('AMBIGUOUS');
    expect(parseBookingPreference('आज ३ बजे', now, 'Asia/Kolkata')).toBe(
      'AMBIGUOUS',
    );
    expect(
      parseBookingPreference('आज सुबह ३ बजे', now, 'Asia/Kolkata'),
    ).toEqual({ date: '2026-11-18', from: 180, until: 181 });
  });

  it.each([
    'today tomorrow',
    'Monday Tuesday',
    '2026-11-20 tomorrow',
    'Nov 20 Monday',
  ])('asks for one day when the customer sends %s', (text) => {
    expect(parseBookingPreference(text, now, 'UTC')).toBe('AMBIGUOUS');
  });

  it('preserves both verified slots in a repeated DST hour', () => {
    const timezone = 'America/New_York';
    const date = new Date('2026-10-31T23:00:00.000Z');
    const preference = parseBookingPreference(
      'tomorrow at 1:30 am',
      date,
      timezone,
    );
    if (!preference || preference === 'AMBIGUOUS')
      throw new Error('Expected a preference.');
    expect(
      filterPreferredSlots(
        [
          '2026-11-01T05:30:00.000Z',
          '2026-11-01T06:30:00.000Z',
          '2026-11-01T07:30:00.000Z',
        ],
        timezone,
        preference,
      ),
    ).toEqual(['2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z']);
    const listing = portfolioSlotList(
      ['2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z'],
      timezone,
      0,
      '2026-11-01',
    );
    expect(listing.text).toContain('1. 1:30 AM GMT-4');
    expect(listing.text).toContain('2. 1:30 AM GMT-5');
    expect(parseBookingPreference('2026-10-30', date, timezone)).toBeNull();
  });

  it('recognizes polite Hinglish meeting requests while keeping negative guards strict', () => {
    expect(
      isNaturalBookingRequest('Bs mujhe apne owner se meeting karwa dijiye'),
    ).toBe(true);
    expect(isNaturalBookingRequest('Meeting karwa do please')).toBe(true);
    expect(isNaturalBookingRequest('Appointment fix karni hai')).toBe(true);
    expect(isNaturalBookingRequest('मीटिंग करवा दीजिए')).toBe(true);
    expect(isNaturalBookingRequest('Meeting cancel karwa dijiye')).toBe(false);
    expect(isNaturalBookingRequest('Meeting karwa do nahi')).toBe(false);
  });

  it('understands everyday month dates without forcing YYYY-MM-DD', () => {
    expect(parseBookingPreference('Friday Nov 20', now, 'UTC')).toEqual({
      date: '2026-11-20',
    });
    expect(parseBookingPreference('28 Nov', now, 'Asia/Kolkata')).toEqual({
      date: '2026-11-28',
    });
    expect(
      parseBookingPreference('5th December at 3 PM', now, 'Asia/Kolkata'),
    ).toEqual({ date: '2026-12-05', from: 900, until: 901 });
    expect(
      parseBookingPreference('Dec 5 afternoon', now, 'Asia/Kolkata'),
    ).toEqual({ date: '2026-12-05', from: 720, until: 1020 });
    expect(parseBookingPreference('Nov 17', now, 'Asia/Kolkata')).toBeNull();
    expect(parseBookingPreference('Feb 30', now, 'Asia/Kolkata')).toBeNull();
    expect(parseBookingPreference('Nov 28 or Dec 1', now, 'Asia/Kolkata')).toBe(
      'AMBIGUOUS',
    );

    const lateDec = new Date('2026-12-20T10:00:00.000Z');
    expect(parseBookingPreference('Jan 5', lateDec, 'Asia/Kolkata')).toEqual({
      date: '2027-01-05',
    });
  });

  it('uses simple everyday English prompts and uncluttered slot lists', () => {
    expect(bookingDatePrompt).not.toContain('YYYY-MM-DD');
    expect(bookingDatePrompt).toContain('Dec 5');
    expect(formatFriendlyIsoDate('2026-12-01')).toBe('Tue, Dec 1');
    expect(
      selectedMeetingTypePrompt('Consultation', 'Asia/Kolkata', {
        date: '2026-12-01',
      }),
    ).toContain('Tue, Dec 1');

    const listed = portfolioSlotList(
      ['2026-12-01T03:30:00.000Z', '2026-12-01T04:00:00.000Z'],
      'Asia/Kolkata',
      0,
      '2026-12-01',
    );
    expect(listed.text).toContain('Tue, Dec 1');
    expect(listed.text).toContain('1. 9:00 AM');
    expect(listed.text).not.toContain('1. 9:00 AM GMT');
  });

  it('handles Hinglish booking clauses, trailing punctuation, dopahar/parso, DD/MM, closest slots, and affirmative replies', () => {
    expect(
      isNaturalBookingRequest(
        'Apke owner ka name kya hai mujhe appointment milne ka book kar do',
      ),
    ).toBe(true);
    expect(isNaturalBookingRequest('Mera appointment book kar do please')).toBe(
      true,
    );
    expect(
      isNaturalBookingRequest('Appointment milne ka book nahi karna'),
    ).toBe(false);

    expect(parseBookingPreference('2026-12-01?', now, 'Asia/Kolkata')).toEqual({
      date: '2026-12-01',
    });
    expect(parseBookingPreference('kal?', now, 'Asia/Kolkata')).toEqual({
      date: '2026-11-19',
    });
    expect(parseBookingPreference('tomorrow?', now, 'Asia/Kolkata')).toEqual({
      date: '2026-11-19',
    });
    expect(parseBookingPreference('aaj dopahar?', now, 'Asia/Kolkata')).toEqual(
      {
        date: '2026-11-18',
        from: 720,
        until: 1020,
      },
    );
    expect(
      parseBookingPreference('day after tomorrow?', now, 'Asia/Kolkata'),
    ).toEqual({
      date: '2026-11-20',
    });
    expect(parseBookingPreference('parso subah', now, 'Asia/Kolkata')).toEqual({
      date: '2026-11-20',
      from: 0,
      until: 720,
    });
    expect(
      parseBookingPreference('kal dopahar 3 baje', now, 'Asia/Kolkata'),
    ).toEqual({
      date: '2026-11-19',
      from: 900,
      until: 901,
    });
    expect(parseBookingPreference('25/11/2026', now, 'Asia/Kolkata')).toEqual({
      date: '2026-11-25',
    });
    expect(parseBookingPreference('05/06/2027', now, 'Asia/Kolkata')).toBe(
      'AMBIGUOUS',
    );

    const daySlots = [
      '2026-11-19T04:30:00.000Z',
      '2026-11-19T09:00:00.000Z',
      '2026-11-19T11:30:00.000Z',
    ];
    const requested = parseBookingPreference(
      'tomorrow shaam 6 pm',
      now,
      'Asia/Kolkata',
    );
    if (!requested || requested === 'AMBIGUOUS') {
      throw new Error('Expected valid preference');
    }
    expect(filterPreferredSlots(daySlots, 'Asia/Kolkata', requested)).toEqual(
      [],
    );
    expect(
      closestPreferredSlots(daySlots, 'Asia/Kolkata', requested, 2),
    ).toEqual(['2026-11-19T09:00:00.000Z', '2026-11-19T11:30:00.000Z']);

    expect(isAffirmativeBookingReply('haan')).toBe(true);
    expect(isAffirmativeBookingReply('Yes please')).toBe(true);
    expect(isAffirmativeBookingReply('no')).toBe(false);
  });
});
