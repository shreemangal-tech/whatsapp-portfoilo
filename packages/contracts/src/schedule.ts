import { z } from 'zod';

import { localTimeSchema } from './clinic.js';

const weekdaySchema = z.number().int().min(0).max(6);
const localDateSchema = z.iso.date();

const timeRangeSchema = z.object({
  weekday: weekdaySchema,
  startLocalTime: localTimeSchema,
  endLocalTime: localTimeSchema,
});

function validateRanges(
  ranges: readonly z.infer<typeof timeRangeSchema>[],
  path: 'weeklySchedules' | 'breaks',
  context: z.RefinementCtx,
): void {
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    const daily = ranges
      .filter((range) => range.weekday === weekday)
      .toSorted((left, right) =>
        left.startLocalTime.localeCompare(right.startLocalTime),
      );
    daily.forEach((range, index) => {
      if (range.startLocalTime >= range.endLocalTime) {
        context.addIssue({
          code: 'custom',
          message: 'Schedule range start must be before end.',
          path: [path, index],
        });
      }
      const previous = daily[index - 1];
      if (
        previous !== undefined &&
        range.startLocalTime < previous.endLocalTime
      ) {
        context.addIssue({
          code: 'custom',
          message: 'Schedule ranges cannot overlap.',
          path: [path, index],
        });
      }
    });
  }
}

export const weeklyScheduleRangeSchema = timeRangeSchema.extend({
  id: z.uuid(),
  isActive: z.boolean(),
});

export const scheduleBreakSchema = timeRangeSchema.extend({ id: z.uuid() });

export const scheduleExceptionSchema = z.object({
  id: z.uuid(),
  localDate: localDateSchema,
  type: z.enum(['CLOSED', 'CUSTOM_HOURS']),
  customStartLocalTime: localTimeSchema.nullable(),
  customEndLocalTime: localTimeSchema.nullable(),
  reason: z.string().nullable(),
});

export const doctorScheduleSchema = z.object({
  doctorId: z.uuid(),
  timezone: z.string().min(1),
  scheduleMode: z.enum(['INHERIT_CLINIC', 'CUSTOM']),
  clinicOpeningHours: z.array(
    timeRangeSchema.extend({ id: z.uuid(), isActive: z.literal(true) }),
  ),
  weeklySchedules: z.array(weeklyScheduleRangeSchema),
  breaks: z.array(scheduleBreakSchema),
  exceptions: z.array(scheduleExceptionSchema),
});

export const replaceDoctorScheduleSchema = z
  .object({
    scheduleMode: z.enum(['INHERIT_CLINIC', 'CUSTOM']).default('CUSTOM'),
    weeklySchedules: z
      .array(timeRangeSchema.extend({ isActive: z.boolean().optional() }))
      .max(56),
    breaks: z.array(timeRangeSchema).max(56),
  })
  .superRefine((value, context) => {
    validateRanges(value.weeklySchedules, 'weeklySchedules', context);
    validateRanges(value.breaks, 'breaks', context);
    if (
      value.scheduleMode === 'INHERIT_CLINIC' &&
      value.weeklySchedules.length > 0
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Inherited schedules cannot define weekly doctor hours.',
        path: ['weeklySchedules'],
      });
    }
    value.breaks.forEach((scheduleBreak, index) => {
      if (value.scheduleMode === 'INHERIT_CLINIC') return;
      const contained = value.weeklySchedules.some(
        (schedule) =>
          schedule.weekday === scheduleBreak.weekday &&
          schedule.isActive !== false &&
          schedule.startLocalTime <= scheduleBreak.startLocalTime &&
          schedule.endLocalTime >= scheduleBreak.endLocalTime,
      );
      if (!contained) {
        context.addIssue({
          code: 'custom',
          message:
            'Each break must be contained within an active schedule range.',
          path: ['breaks', index],
        });
      }
    });
  });

export const createScheduleExceptionSchema = z
  .object({
    localDate: localDateSchema,
    type: z.enum(['CLOSED', 'CUSTOM_HOURS']),
    customStartLocalTime: localTimeSchema.nullable().optional(),
    customEndLocalTime: localTimeSchema.nullable().optional(),
    reason: z.string().trim().min(1).max(500).nullable().optional(),
  })
  .superRefine((value, context) => {
    const start = value.customStartLocalTime ?? null;
    const end = value.customEndLocalTime ?? null;
    if (value.type === 'CLOSED' && (start !== null || end !== null)) {
      context.addIssue({
        code: 'custom',
        message: 'Closed exceptions cannot define custom hours.',
        path: ['type'],
      });
    }
    if (
      value.type === 'CUSTOM_HOURS' &&
      (start === null || end === null || start >= end)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Custom hours require a start time before an end time.',
        path: ['customStartLocalTime'],
      });
    }
  });

export type CreateScheduleException = z.infer<
  typeof createScheduleExceptionSchema
>;
export type DoctorSchedule = z.infer<typeof doctorScheduleSchema>;
export type ReplaceDoctorSchedule = z.infer<typeof replaceDoctorScheduleSchema>;
export type ScheduleException = z.infer<typeof scheduleExceptionSchema>;

// HTTP input preserves the stored mode when omitted; full effective-mode
// validation still uses replaceDoctorScheduleSchema after loading the Doctor.
export const replaceDoctorScheduleRequestSchema = z.strictObject({
  scheduleMode: z.enum(['INHERIT_CLINIC', 'CUSTOM']).optional(),
  weeklySchedules: replaceDoctorScheduleSchema.shape.weeklySchedules,
  breaks: replaceDoctorScheduleSchema.shape.breaks,
});
export const replaceDoctorOwnScheduleSchema =
  replaceDoctorScheduleRequestSchema.omit({ scheduleMode: true });

export function inheritedScheduleBreakIssues(
  breaks: readonly z.infer<typeof timeRangeSchema>[],
  openingHours: readonly z.infer<typeof timeRangeSchema>[],
) {
  return breaks.flatMap((row, index) =>
    openingHours.some(
      (hour) =>
        hour.weekday === row.weekday &&
        hour.startLocalTime <= row.startLocalTime &&
        hour.endLocalTime >= row.endLocalTime,
    )
      ? []
      : [
          {
            code: 'BREAK_OUTSIDE_EFFECTIVE_HOURS',
            message:
              'Each doctor break must fit inside clinic working hours for the same weekday.',
            path: ['breaks', String(index)],
          },
        ],
  );
}
