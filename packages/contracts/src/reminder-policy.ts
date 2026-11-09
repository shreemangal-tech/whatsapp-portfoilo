export interface ReminderScheduleInput {
  status: string;
  allowed: boolean;
  anchorMillis: number;
  nowMillis: number;
  reminder24HourEnabled: boolean;
  reminder2HourEnabled: boolean;
}

const rules = [
  { flag: 'reminder24HourEnabled', minutes: 1440, type: '24_HOUR' },
  { flag: 'reminder2HourEnabled', minutes: 120, type: '2_HOUR' },
] as const;

/** Pure policy shared by SQL and Firestore; queue adapters resolve the anchor. */
export function reminderSchedule(input: ReminderScheduleInput) {
  if (input.status !== 'CONFIRMED' || !input.allowed) return [];
  return rules.flatMap((rule) => {
    const scheduledMillis = input.anchorMillis - rule.minutes * 60000;
    return input[rule.flag] && scheduledMillis > input.nowMillis
      ? [
          {
            reminderType: rule.type,
            scheduledFor: new Date(scheduledMillis).toISOString(),
          },
        ]
      : [];
  });
}
