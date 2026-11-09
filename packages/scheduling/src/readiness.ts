import { DateTime } from 'luxon';
import {
  SlotEngine,
  type LocalException,
  type SlotEngineInput,
} from './slot-engine.js';

export type ReadinessInput = Omit<
  SlotEngineInput,
  'localDate' | 'exception' | 'appointments' | 'now'
> & {
  isBookable: boolean;
  exceptions: readonly LocalException[];
};
export function bookingReady(input: ReadinessInput, now: Date): boolean {
  if (!input.isBookable) return false;
  const today = DateTime.fromJSDate(now, { zone: input.timezone }).startOf(
    'day',
  );
  if (!today.isValid) return false;
  const engine = new SlotEngine();
  for (let offset = 0; offset <= input.bookingHorizonDays; offset++) {
    const localDate = today.plus({ days: offset }).toISODate();
    const exception = input.exceptions.find(
      (row) => row.localDate === localDate,
    );
    if (
      engine.generate({
        ...input,
        localDate,
        now,
        appointments: [],
        ...(exception === undefined ? {} : { exception }),
      }).length > 0
    )
      return true;
  }
  return false;
}
