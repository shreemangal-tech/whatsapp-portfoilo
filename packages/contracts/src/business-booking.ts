import { z } from 'zod';

/** P-003: exactly one owner-managed calendar per business. */
export const businessBookingModeSchema = z.enum([
  'INSTANT',
  'OWNER_APPROVAL',
  'REQUEST_ONLY',
]);

const localMinuteSchema = z.number().int().min(0).max(1440);
const timeRangeSchema = z
  .object({
    startMinute: localMinuteSchema,
    endMinute: localMinuteSchema,
  })
  .strict()
  .refine(({ startMinute, endMinute }) => startMinute < endMinute, {
    message: 'End must be after start.',
  });

const dayScheduleSchema = z
  .object({
    weekday: z.number().int().min(0).max(6),
    windows: z.array(timeRangeSchema).max(6),
    breaks: z.array(timeRangeSchema).max(6),
  })
  .strict()
  .superRefine(({ windows, breaks }, context) => {
    const ordered = [...windows].sort((a, b) => a.startMinute - b.startMinute);
    for (let index = 1; index < ordered.length; index += 1) {
      const previous = ordered[index - 1];
      const current = ordered[index];
      if (previous && current && previous.endMinute > current.startMinute) {
        context.addIssue({
          code: 'custom',
          message: 'Working windows must not overlap.',
          path: ['windows'],
        });
      }
    }
    for (const item of breaks) {
      if (
        !windows.some(
          (window) =>
            item.startMinute >= window.startMinute &&
            item.endMinute <= window.endMinute,
        )
      ) {
        context.addIssue({
          code: 'custom',
          message: 'Break must be inside working hours.',
          path: ['breaks'],
        });
      }
    }
    const sortedBreaks = [...breaks].sort(
      (a, b) => a.startMinute - b.startMinute,
    );
    for (let index = 1; index < sortedBreaks.length; index += 1) {
      const previous = sortedBreaks[index - 1];
      const current = sortedBreaks[index];
      if (previous && current && previous.endMinute > current.startMinute) {
        context.addIssue({
          code: 'custom',
          message: 'Breaks must not overlap.',
          path: ['breaks'],
        });
      }
    }
  });

export const businessMeetingTypeSchema = z
  .object({
    id: z.uuid(),
    name: z.string().trim().min(1).max(100),
    durationMinutes: z.number().int().min(5).max(480),
    active: z.boolean(),
  })
  .strict();

const businessBookingPolicyFields = z
  .object({
    /** Always the authenticated business ID, never a selectable staff ID. */
    businessId: z.uuid(),
    mode: businessBookingModeSchema,
    timezone: z.string().trim().min(1).max(100),
    bufferBeforeMinutes: z.number().int().min(0).max(120),
    bufferAfterMinutes: z.number().int().min(0).max(120),
    minimumNoticeMinutes: z.number().int().min(0).max(43200),
    maximumAdvanceDays: z.number().int().min(1).max(365),
    meetingTypes: z.array(businessMeetingTypeSchema).max(30),
    weeklyHours: z.array(dayScheduleSchema).length(7),
    closedDates: z.array(z.iso.date()).max(366),
    updatedAt: z.iso.datetime(),
  })
  .strict();

function validateBookingPolicy(
  {
    weeklyHours,
    meetingTypes,
    closedDates,
  }: Pick<
    z.infer<typeof businessBookingPolicyFields>,
    'weeklyHours' | 'meetingTypes' | 'closedDates'
  >,
  context: z.RefinementCtx,
) {
  if (new Set(weeklyHours.map((day) => day.weekday)).size !== 7) {
    context.addIssue({
      code: 'custom',
      message: 'Provide each weekday exactly once.',
      path: ['weeklyHours'],
    });
  }
  if (
    new Set(meetingTypes.map((type) => type.id)).size !== meetingTypes.length
  ) {
    context.addIssue({
      code: 'custom',
      message: 'Meeting type IDs must be unique.',
      path: ['meetingTypes'],
    });
  }
  if (new Set(closedDates).size !== closedDates.length) {
    context.addIssue({
      code: 'custom',
      message: 'Closed dates must be unique.',
      path: ['closedDates'],
    });
  }
}

export const businessBookingPolicySchema =
  businessBookingPolicyFields.superRefine(validateBookingPolicy);

export const updateBusinessBookingPolicySchema = businessBookingPolicyFields
  .omit({ businessId: true, updatedAt: true })
  .superRefine(validateBookingPolicy);

export type BusinessBookingPolicy = z.infer<typeof businessBookingPolicySchema>;
export type UpdateBusinessBookingPolicy = z.infer<
  typeof updateBusinessBookingPolicySchema
>;

export interface BookingTimeInterval {
  startMinute: number;
  endMinute: number;
}

/** Subtract configured breaks from open windows to get continuous bookable intervals. */
export function availableDayIntervals(
  windows: readonly BookingTimeInterval[],
  breaks: readonly BookingTimeInterval[] = [],
): BookingTimeInterval[] {
  let intervals = windows
    .filter((window) => window.startMinute < window.endMinute)
    .map(({ startMinute, endMinute }) => ({ startMinute, endMinute }));
  for (const pause of breaks) {
    if (pause.startMinute >= pause.endMinute) continue;
    intervals = intervals.flatMap((interval) => {
      if (
        pause.endMinute <= interval.startMinute ||
        pause.startMinute >= interval.endMinute
      ) {
        return [interval];
      }
      const next: BookingTimeInterval[] = [];
      if (interval.startMinute < pause.startMinute) {
        next.push({
          startMinute: interval.startMinute,
          endMinute: pause.startMinute,
        });
      }
      if (pause.endMinute < interval.endMinute) {
        next.push({
          startMinute: pause.endMinute,
          endMinute: interval.endMinute,
        });
      }
      return next;
    });
  }
  return intervals.sort(
    (left, right) =>
      left.startMinute - right.startMinute || left.endMinute - right.endMinute,
  );
}

export function longestBookableShiftMinutes(
  weeklyHours: readonly {
    windows: readonly BookingTimeInterval[];
    breaks?: readonly BookingTimeInterval[];
  }[],
): number {
  let longest = 0;
  for (const day of weeklyHours) {
    for (const interval of availableDayIntervals(
      day.windows,
      day.breaks ?? [],
    )) {
      const duration = interval.endMinute - interval.startMinute;
      if (duration > longest) longest = duration;
    }
  }
  return longest;
}

export function hasInvalidBookingNoticeWindow(
  policy:
    | {
        minimumNoticeMinutes?: number | null;
        maximumAdvanceDays?: number | null;
      }
    | null
    | undefined,
): boolean {
  return (
    typeof policy?.minimumNoticeMinutes === 'number' &&
    typeof policy.maximumAdvanceDays === 'number' &&
    policy.minimumNoticeMinutes >= policy.maximumAdvanceDays * 1440
  );
}

export interface BookabilityCheckPolicy {
  mode: 'INSTANT' | 'OWNER_APPROVAL' | 'REQUEST_ONLY';
  meetingTypes: readonly {
    active: boolean;
    durationMinutes: number;
    name?: string;
  }[];
  weeklyHours: readonly {
    windows: readonly BookingTimeInterval[];
    breaks?: readonly BookingTimeInterval[];
  }[];
  bufferBeforeMinutes?: number;
  bufferAfterMinutes?: number;
  minimumNoticeMinutes?: number;
  maximumAdvanceDays?: number;
}

/**
 * True only when the policy enables booking AND has at least one active meeting
 * type that actually fits inside open weekly timings (after subtracting breaks)
 * within a valid notice/advance window.
 */
export function hasBookableTimings(
  policy: BookabilityCheckPolicy | null | undefined,
  options: { includeBuffersInWindow?: boolean } = {},
): boolean {
  if (!policy || policy.mode === 'REQUEST_ONLY') return false;
  const activeTypes = policy.meetingTypes.filter(
    (type) =>
      type.active && (type.name === undefined || type.name.trim().length > 0),
  );
  if (activeTypes.length === 0) return false;
  if (hasInvalidBookingNoticeWindow(policy)) return false;
  const shortestDuration = Math.min(
    ...activeTypes.map((type) => type.durationMinutes),
  );
  const buffers = options.includeBuffersInWindow
    ? (policy.bufferBeforeMinutes ?? 0) + (policy.bufferAfterMinutes ?? 0)
    : 0;
  return (
    longestBookableShiftMinutes(policy.weeklyHours) >=
    shortestDuration + buffers
  );
}
