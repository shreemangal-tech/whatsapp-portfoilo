import { DateTime } from 'luxon';
import type { LocalRange, LocalException } from './slot-engine.js';

export interface DerivedTokenSession {
  doctorId: string;
  startsAt: Date;
  endsAt: Date;
  localDate: string;
  timezone: string;
}
/** Session identity follows working ranges, not breaks or hidden booking slots. */
export function deriveTokenSessions(input: {
  doctorId: string;
  localDate: string;
  timezone: string;
  weeklySchedules: readonly LocalRange[];
  exceptions: readonly LocalException[];
}): DerivedTokenSession[] {
  const { doctorId, localDate, timezone } = input;
  const day = DateTime.fromISO(localDate, { zone: timezone });
  const invalid = () => new Error('INVALID_TOKEN_QUEUE_INPUT');
  if (!day.isValid || day.toISODate() !== localDate) throw invalid();
  const exception = input.exceptions.find((row) => row.localDate === localDate);
  if (exception?.type === 'CLOSED') return [];
  const ranges =
    exception?.type === 'CUSTOM_HOURS'
      ? exception.customStartLocalTime === null ||
        exception.customEndLocalTime === null
        ? []
        : [
            {
              startLocalTime: exception.customStartLocalTime,
              endLocalTime: exception.customEndLocalTime,
            },
          ]
      : input.weeklySchedules.filter(
          (row) => row.isActive !== false && row.weekday === day.weekday % 7,
        );
  const instant = (time: string) => {
    const value = DateTime.fromISO(`${localDate}T${time}`, { zone: timezone });
    if (!value.isValid || value.toISODate() !== localDate) throw invalid();
    return value.toUTC().toJSDate();
  };
  return ranges
    .map((row) => ({
      doctorId,
      localDate,
      timezone,
      startsAt: instant(row.startLocalTime),
      endsAt: instant(row.endLocalTime),
    }))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}
