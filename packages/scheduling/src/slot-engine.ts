import { DateTime } from 'luxon';

export interface LocalRange {
  weekday: number;
  startLocalTime: string;
  endLocalTime: string;
  isActive?: boolean;
}

export interface LocalBreak {
  weekday: number;
  startLocalTime: string;
  endLocalTime: string;
}

export interface LocalException {
  localDate: string;
  type: 'CLOSED' | 'CUSTOM_HOURS';
  customStartLocalTime: string | null;
  customEndLocalTime: string | null;
}

export interface ExistingAppointment {
  startAt: Date;
  endAt: Date;
  status: 'HELD' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW';
}

export interface SlotEngineInput {
  localDate: string;
  timezone: string;
  weeklySchedules: readonly LocalRange[];
  breaks: readonly LocalBreak[];
  exception?: LocalException;
  durationMinutes: number;
  leadTimeMinutes: number;
  bookingHorizonDays: number;
  now: Date;
  appointments: readonly ExistingAppointment[];
}

export interface GeneratedSlot {
  localDate: string;
  startLocalTime: string;
  endLocalTime: string;
  startAt: Date;
  endAt: Date;
}

function minutes(value: string): number {
  const [hour = '0', minute = '0'] = value.split(':');
  return Number(hour) * 60 + Number(minute);
}

function wallTime(value: number): string {
  const hour = Math.floor(value / 60);
  const minute = value % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function overlaps(
  start: number,
  end: number,
  otherStart: number,
  otherEnd: number,
): boolean {
  return start < otherEnd && end > otherStart;
}

export class SlotEngine {
  generate(input: SlotEngineInput): GeneratedSlot[] {
    const requestedDay = DateTime.fromISO(input.localDate, {
      zone: input.timezone,
    }).startOf('day');
    const now = DateTime.fromJSDate(input.now, { zone: input.timezone });
    if (!requestedDay.isValid || !now.isValid) return [];
    const today = now.startOf('day');
    if (
      requestedDay < today ||
      requestedDay > today.plus({ days: input.bookingHorizonDays })
    ) {
      return [];
    }

    const exception =
      input.exception?.localDate === input.localDate
        ? input.exception
        : undefined;
    if (exception?.type === 'CLOSED') return [];
    const weekday = requestedDay.weekday % 7;
    const ranges =
      exception?.type === 'CUSTOM_HOURS' &&
      exception.customStartLocalTime !== null &&
      exception.customEndLocalTime !== null
        ? [
            {
              startLocalTime: exception.customStartLocalTime,
              endLocalTime: exception.customEndLocalTime,
            },
          ]
        : input.weeklySchedules.filter(
            (range) => range.weekday === weekday && range.isActive !== false,
          );
    const dailyBreaks = input.breaks.filter(
      (scheduleBreak) => scheduleBreak.weekday === weekday,
    );
    const leadThreshold = DateTime.fromJSDate(input.now, { zone: 'utc' }).plus({
      minutes: input.leadTimeMinutes,
    });
    const blockingAppointments = input.appointments.filter(
      (appointment) =>
        appointment.status === 'HELD' || appointment.status === 'CONFIRMED',
    );
    const slots: GeneratedSlot[] = [];

    for (const range of ranges) {
      const rangeStart = minutes(range.startLocalTime);
      const rangeEnd = minutes(range.endLocalTime);
      for (
        let candidateStart = rangeStart;
        candidateStart + input.durationMinutes <= rangeEnd;
        candidateStart += input.durationMinutes
      ) {
        const candidateEnd = candidateStart + input.durationMinutes;
        if (
          dailyBreaks.some((scheduleBreak) =>
            overlaps(
              candidateStart,
              candidateEnd,
              minutes(scheduleBreak.startLocalTime),
              minutes(scheduleBreak.endLocalTime),
            ),
          )
        ) {
          continue;
        }

        const requestedStartTime = wallTime(candidateStart);
        const start = DateTime.fromISO(
          `${input.localDate}T${requestedStartTime}`,
          { zone: input.timezone },
        );
        if (
          !start.isValid ||
          start.toISODate() !== input.localDate ||
          start.toFormat('HH:mm') !== requestedStartTime
        ) {
          continue;
        }
        const end = start.plus({ minutes: input.durationMinutes });
        if (start.toUTC() < leadThreshold) continue;
        const startAt = start.toJSDate();
        const endAt = end.toJSDate();
        if (
          blockingAppointments.some(
            (appointment) =>
              startAt < appointment.endAt && endAt > appointment.startAt,
          )
        ) {
          continue;
        }
        slots.push({
          endAt,
          endLocalTime: end.setZone(input.timezone).toFormat('HH:mm'),
          localDate: input.localDate,
          startAt,
          startLocalTime: requestedStartTime,
        });
      }
    }
    return slots.toSorted(
      (left, right) => left.startAt.getTime() - right.startAt.getTime(),
    );
  }
}
