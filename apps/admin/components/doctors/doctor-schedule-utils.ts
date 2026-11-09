import type { DoctorSchedule } from '@clinic/contracts';

export const doctorWeekdays = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export function serializeDoctorSchedule(schedule: DoctorSchedule): string {
  return JSON.stringify({
    breaks: schedule.breaks
      .map(({ endLocalTime, startLocalTime, weekday }) => ({
        endLocalTime,
        startLocalTime,
        weekday,
      }))
      .toSorted(scheduleRangeSort),
    scheduleMode: schedule.scheduleMode,
    weeklySchedules: schedule.weeklySchedules
      .filter(({ isActive }) => isActive)
      .map(({ endLocalTime, startLocalTime, weekday }) => ({
        endLocalTime,
        startLocalTime,
        weekday,
      }))
      .toSorted(scheduleRangeSort),
  });
}

export function doctorScheduleValidationIssues(
  schedule: DoctorSchedule,
): string[] {
  const issues: string[] = [];
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    const ranges = schedule.weeklySchedules
      .filter((item) => item.weekday === weekday && item.isActive)
      .toSorted((left, right) =>
        left.startLocalTime.localeCompare(right.startLocalTime),
      );
    ranges.forEach((range, index) => {
      if (range.startLocalTime >= range.endLocalTime) {
        issues.push(
          `${weekdayLabel(weekday)}: working start time must be before end time.`,
        );
      }
      const previous = ranges[index - 1];
      if (
        previous !== undefined &&
        range.startLocalTime < previous.endLocalTime
      ) {
        issues.push(
          `${weekdayLabel(weekday)}: working periods cannot overlap.`,
        );
      }
    });
  }

  schedule.breaks.forEach((breakItem) => {
    if (breakItem.startLocalTime >= breakItem.endLocalTime) {
      issues.push(
        `${weekdayLabel(breakItem.weekday)}: break start must be before end.`,
      );
      return;
    }
    const sourceRanges =
      schedule.scheduleMode === 'INHERIT_CLINIC'
        ? schedule.clinicOpeningHours
        : schedule.weeklySchedules;
    const contained = sourceRanges.some(
      (range) =>
        range.isActive &&
        range.weekday === breakItem.weekday &&
        range.startLocalTime <= breakItem.startLocalTime &&
        range.endLocalTime >= breakItem.endLocalTime,
    );
    if (!contained) {
      issues.push(
        `${weekdayLabel(breakItem.weekday)}: each break must sit inside working hours.`,
      );
    }
  });

  return [...new Set(issues)];
}

export function nextDoctorScheduleHour(value: string): string {
  const [hoursText = '9', minutes = '00'] = value.split(':');
  const hours = Number(hoursText);
  const next = Math.min(hours + 1, 23);
  if (next === hours) return '23:59';
  return `${String(next).padStart(2, '0')}:${minutes}`;
}

function weekdayLabel(weekday: number): string {
  return doctorWeekdays[weekday] ?? `Weekday ${String(weekday)}`;
}

function scheduleRangeSort(
  left: { weekday: number; startLocalTime: string; endLocalTime: string },
  right: { weekday: number; startLocalTime: string; endLocalTime: string },
): number {
  if (left.weekday !== right.weekday) return left.weekday - right.weekday;
  const start = left.startLocalTime.localeCompare(right.startLocalTime);
  return start !== 0
    ? start
    : left.endLocalTime.localeCompare(right.endLocalTime);
}
