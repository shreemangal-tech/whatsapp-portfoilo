import {
  containsInternalReplyReference,
  sanitizeReplyText,
} from './reply-text-sanitizer.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { TurnScope } from './turn-scope.js';

export const calendarOfferSchema = z.strictObject({
  readEvidenceId: z.string().min(1),
  slotRef: z.string().min(1),
  meetingTypeId: z.uuid(),
  meetingTypeName: z.string().min(1).max(100),
  startsAt: z.iso.datetime(),
  timezone: z.string().min(1),
  displayText: z.string().min(1).max(256),
});
export type CalendarOffer = z.infer<typeof calendarOfferSchema>;
export const calendarOfferInstructions =
  ' For a unit offering available times, select only the desired localSlots.slotRef values in offeredSlotRefs. Do not claim counts, earliest/latest times, exclusive availability or other unselected slots in free prose when offering choices. For a single selected matching requested time, a brief friendly 12-hour mention is permitted; do not repeat a list of choices in free prose. The server appends the exact selected calendar choices before independent verification. An availability read alone is not a customer-visible offer. Use no offeredSlotRefs when there are no available choices.';

interface CalendarReadSource {
  evidenceId: string;
  meetingTypeId: string;
  meetingTypeName?: string | undefined;
  timezone: string;
  slots: readonly string[];
}

export function offeredSlotRef(
  clinicId: string,
  conversationId: string,
  meetingTypeId: string,
  startsAt: string,
): string {
  return (
    'slot:' +
    createHash('sha256')
      .update(
        JSON.stringify([clinicId, conversationId, meetingTypeId, startsAt]),
      )
      .digest('hex')
      .slice(0, 32)
  );
}

/** Public, scoped choices from a real read. A choice is not yet an offer. */
export function calendarOfferChoices(
  scope: Pick<TurnScope, 'clinicId' | 'conversationId'>,
  reads: readonly CalendarReadSource[],
): CalendarOffer[] {
  return reads.flatMap((read) => {
    const meetingTypeName = read.meetingTypeName;
    if (!meetingTypeName) return [];
    const date = new Intl.DateTimeFormat('en-CA', {
      timeZone: read.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: read.timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'longOffset',
    });
    return read.slots.map((startsAt) => {
      const instant = new Date(startsAt);
      return calendarOfferSchema.parse({
        readEvidenceId: read.evidenceId,
        slotRef: offeredSlotRef(
          scope.clinicId,
          scope.conversationId,
          read.meetingTypeId,
          startsAt,
        ),
        meetingTypeId: read.meetingTypeId,
        meetingTypeName,
        startsAt,
        timezone: read.timezone,
        displayText: `${meetingTypeName} — ${date.format(instant)} ${time.format(instant)} (${read.timezone})`,
      });
    });
  });
}

/** Alias order is global to the read batch, never recomputed on a scoped subset. */
export function calendarSlotAliases(
  scope: Pick<TurnScope, 'clinicId' | 'conversationId'>,
  reads: readonly CalendarReadSource[],
): Map<string, string> {
  return new Map(
    [
      ...new Set(
        calendarOfferChoices(scope, reads).map((choice) => choice.slotRef),
      ),
    ].map((ref, index) => [`S${String(index + 1)}`, ref]),
  );
}

interface ProposedUnit {
  id: string;
  spanIds: string[];
  evidenceIds: string[];
  text: string;
  offeredSlotRefs?: string[] | undefined;
}
export interface RenderedCalendarUnit {
  id: string;
  spanIds: string[];
  evidenceIds: string[];
  text: string;
  calendarOffers?: CalendarOffer[];
}

/** The model selects references, never labels or offer authority. Render the
 * selected real choices BEFORE independent verification of the exact text.
 */
export function renderCalendarOffers(
  scope: Pick<TurnScope, 'clinicId' | 'conversationId'>,
  reads: readonly CalendarReadSource[],
  unit: ProposedUnit,
  aliases = calendarSlotAliases(scope, reads),
): RenderedCalendarUnit | null {
  const refs = unit.offeredSlotRefs ?? [];
  const choices = new Map(
    calendarOfferChoices(scope, reads).map((choice) => [
      choice.slotRef,
      choice,
    ]),
  );
  const offers: CalendarOffer[] = [];
  for (const ref of new Set(refs.map((ref) => aliases.get(ref) ?? ref))) {
    const choice = choices.get(ref);
    if (choice) offers.push(choice);
    if (offers.length === 20) break;
  }
  const text = [
    sanitizeReplyText(unit.text, [...aliases.keys()]),
    ...offers.map((offer) => `• ${offer.displayText}`),
  ].join('\n');
  if (
    !text.trim() ||
    text.length > 4096 ||
    containsInternalReplyReference(text)
  )
    return null;
  return {
    id: unit.id,
    spanIds: unit.spanIds,
    evidenceIds: [
      ...new Set([
        ...unit.evidenceIds,
        ...offers.map((offer) => offer.readEvidenceId),
      ]),
    ],
    text,
    ...(offers.length ? { calendarOffers: offers } : {}),
  };
}

/** Check committed metadata against exact server choices, cited evidence and
 * displayed rows. A read digest or provider-authored slot label is insufficient.
 */
export function validateCalendarOffers(
  scope: Pick<TurnScope, 'clinicId' | 'conversationId'>,
  reads: readonly CalendarReadSource[],
  envelope: {
    text: string;
    evidenceIds: string[];
    calendarOffers?: CalendarOffer[] | undefined;
  },
): boolean {
  const offers = envelope.calendarOffers ?? [];
  if (
    offers.length > 208 ||
    new Set(offers.map((offer) => offer.slotRef)).size !== offers.length
  )
    return false;
  if (!offers.length) return true;
  const choices = new Map(
    calendarOfferChoices(scope, reads).map((choice) => [
      `${choice.readEvidenceId}:${choice.slotRef}`,
      choice,
    ]),
  );
  return offers.every((offer) => {
    const parsed = calendarOfferSchema.safeParse(offer);
    const choice = choices.get(`${offer.readEvidenceId}:${offer.slotRef}`);
    return (
      parsed.success &&
      choice !== undefined &&
      JSON.stringify(parsed.data) === JSON.stringify(choice) &&
      envelope.evidenceIds.includes(offer.readEvidenceId) &&
      envelope.text.includes(`• ${offer.displayText}`)
    );
  });
}
