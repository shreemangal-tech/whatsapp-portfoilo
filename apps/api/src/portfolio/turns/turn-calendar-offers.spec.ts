import { describe, expect, it } from 'vitest';
import {
  calendarOfferChoices,
  calendarSlotAliases,
  renderCalendarOffers,
  validateCalendarOffers,
} from './turn-calendar-offers.js';

const scope = { clinicId: 'tenant-a', conversationId: 'conversation-a' };
const read = {
  evidenceId: 'read-a',
  meetingTypeId: '11111111-1111-4111-8111-111111111111',
  meetingTypeName: 'Published meeting type',
  timezone: 'UTC',
  slots: ['2026-12-01T09:00:00.000Z', '2026-12-01T09:30:00.000Z'],
};
const unit = {
  id: 'reply',
  spanIds: ['current'],
  evidenceIds: [read.evidenceId],
  text: 'Available choices:',
};

describe('exact server-rendered calendar offers', () => {
  it('renders only the selected real choice and leaves the proposal unchanged', () => {
    const choices = calendarOfferChoices(scope, [read]);
    const first = choices[0];
    const second = choices[1];
    if (!first || !second) throw new Error('Expected choices');
    const proposal = { ...unit, offeredSlotRefs: [first.slotRef] };
    const before = JSON.stringify(proposal);
    const rendered = renderCalendarOffers(scope, [read], proposal);
    expect(rendered?.calendarOffers).toEqual([first]);
    expect(rendered?.text).toContain(`• ${first.displayText}`);
    expect(rendered?.text).not.toContain(second.displayText);
    expect(JSON.stringify(proposal)).toBe(before);
    if (!rendered) throw new Error('Expected rendered unit');
    expect(validateCalendarOffers(scope, [read], rendered)).toBe(true);
  });

  it('does not turn a cited read or model prose into an offer', () => {
    const rendered = renderCalendarOffers(scope, [read], unit);
    expect(rendered?.calendarOffers).toBeUndefined();
    expect(rendered?.text).toBe(unit.text);
  });

  it('hydrates evidence and ignores invalid or duplicate slot references', () => {
    const choice = calendarOfferChoices(scope, [read])[0];
    if (!choice) throw new Error('Expected choice');
    const rendered = renderCalendarOffers(scope, [read], {
      ...unit,
      evidenceIds: [],
      offeredSlotRefs: ['not-from-read', choice.slotRef, choice.slotRef],
    });
    expect(rendered?.evidenceIds).toEqual([read.evidenceId]);
    expect(rendered?.calendarOffers).toEqual([choice]);
    if (!rendered) throw new Error('Expected rendered unit');
    expect(validateCalendarOffers(scope, [read], rendered)).toBe(true);
  });

  it('rejects a choice from another tenant or conversation', () => {
    const choice = calendarOfferChoices(scope, [read])[0];
    if (!choice) throw new Error('Expected choice');
    for (const other of [
      { ...scope, clinicId: 'tenant-b' },
      { ...scope, conversationId: 'conversation-b' },
    ]) {
      expect(
        renderCalendarOffers(other, [read], {
          ...unit,
          offeredSlotRefs: [choice.slotRef],
        })?.calendarOffers,
      ).toBeUndefined();
      expect(
        validateCalendarOffers(other, [read], {
          ...unit,
          text: `• ${choice.displayText}`,
          calendarOffers: [choice],
        }),
      ).toBe(false);
    }
  });

  it('rejects forged labels, instants, citations and missing displayed rows', () => {
    const choice = calendarOfferChoices(scope, [read])[0];
    if (!choice) throw new Error('Expected choice');
    const envelope = {
      ...unit,
      text: `• ${choice.displayText}`,
      calendarOffers: [choice],
    };
    for (const invalid of [
      { ...envelope, text: 'No calendar choices were rendered.' },
      { ...envelope, evidenceIds: ['foreign-read'] },
      {
        ...envelope,
        calendarOffers: [{ ...choice, displayText: 'Invented label' }],
      },
      { ...envelope, calendarOffers: [{ ...choice, startsAt: read.slots[1] }] },
      { ...envelope, calendarOffers: [choice, choice] },
    ])
      expect(
        validateCalendarOffers(scope, [read], invalid as typeof envelope),
      ).toBe(false);
  });

  it('preserves strict metadata validation after JSON key reordering', () => {
    const choice = calendarOfferChoices(scope, [read])[0];
    if (!choice) throw new Error('Expected choice');
    const reordered = Object.fromEntries(Object.entries(choice).reverse());
    expect(
      validateCalendarOffers(scope, [read], {
        ...unit,
        text: `• ${choice.displayText}`,
        calendarOffers: [reordered as typeof choice],
      }),
    ).toBe(true);
  });

  it('distinguishes repeated local clock times with actual UTC offsets', () => {
    const choices = calendarOfferChoices(scope, [
      {
        ...read,
        timezone: 'America/New_York',
        slots: ['2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z'],
      },
    ]);
    expect(choices.map((choice) => choice.displayText)).toEqual([
      'Published meeting type — 2026-11-01 01:30 GMT-04:00 (America/New_York)',
      'Published meeting type — 2026-11-01 01:30 GMT-05:00 (America/New_York)',
    ]);
    expect(new Set(choices.map((choice) => choice.slotRef)).size).toBe(2);
  });

  it('refuses an oversized reply rather than truncating a selected choice', () => {
    const choice = calendarOfferChoices(scope, [read])[0];
    if (!choice) throw new Error('Expected choice');
    expect(
      renderCalendarOffers(scope, [read], {
        ...unit,
        text: 'x'.repeat(4096),
        offeredSlotRefs: [choice.slotRef],
      }),
    ).toBeNull();
  });
});

describe('short slot references and customer-safe rendering', () => {
  it('resolves aliases and raw references to the same exact deduplicated offer', () => {
    const aliases = calendarSlotAliases(scope, [read]);
    const first = calendarOfferChoices(scope, [read])[0];
    if (!first) throw new Error('Expected slot');
    const result = renderCalendarOffers(
      scope,
      [read],
      {
        ...unit,
        evidenceIds: [],
        offeredSlotRefs: ['S1', first.slotRef, 'unknown'],
        text: 'Available option – slot:a6546fd86399bf6db4dc3168efc09451',
      },
      aliases,
    );
    if (!result) throw new Error('Expected rendered offer');
    expect(result.calendarOffers).toEqual([first]);
    expect(result.text).not.toContain('slot:');
    expect(result.text).toContain('Available option\n');
    expect(validateCalendarOffers(scope, [read], result)).toBe(true);
  });

  it('never interprets an alias against a different scoped subset', () => {
    const second = {
      ...read,
      evidenceId: 'read-b',
      slots: ['2026-12-01T12:00:00.000Z'],
    };
    const aliases = calendarSlotAliases(scope, [read, second]);
    const result = renderCalendarOffers(
      scope,
      [second],
      { ...unit, evidenceIds: [], offeredSlotRefs: ['S1', 'S3'] },
      aliases,
    );
    expect(result?.calendarOffers).toEqual(
      calendarOfferChoices(scope, [second]),
    );
  });
});
