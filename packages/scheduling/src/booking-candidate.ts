import type { EffectiveBookingTerms } from './booking-terms.js';
import {
  SlotEngine,
  type ExistingAppointment,
  type GeneratedSlot,
} from './slot-engine.js';
export interface EffectiveBookingCandidate {
  bookingMode: 'TIME_SLOT' | 'TOKEN_QUEUE';
  bookingHorizonDays: number;
  breaks: readonly {
    endLocalTime: string;
    startLocalTime: string;
    weekday: number;
  }[];
  doctorId: string;
  doctorName: string;
  exceptions: readonly {
    customEndLocalTime: string | null;
    customStartLocalTime: string | null;
    localDate: string;
    type: 'CLOSED' | 'CUSTOM_HOURS';
  }[];
  isBookable: boolean;
  leadTimeMinutes: number;
  service: { id: string; isActive: boolean; name: string } | null;
  terms: EffectiveBookingTerms;
  timezone: string;
  weeklySchedules: readonly {
    endLocalTime: string;
    isActive: boolean;
    startLocalTime: string;
    weekday: number;
  }[];
}

export function generateBookingSlots(
  candidate: EffectiveBookingCandidate,
  localDate: string,
  now: Date,
  appointments: readonly ExistingAppointment[],
): GeneratedSlot[] {
  if (!candidate.isBookable) return [];
  const exception = candidate.exceptions.find(
    (item) => item.localDate === localDate,
  );
  return new SlotEngine().generate({
    appointments,
    bookingHorizonDays: candidate.bookingHorizonDays,
    breaks: candidate.breaks,
    durationMinutes: candidate.terms.durationMinutes,
    ...(exception === undefined ? {} : { exception }),
    leadTimeMinutes: candidate.leadTimeMinutes,
    localDate,
    now,
    timezone: candidate.timezone,
    weeklySchedules: candidate.weeklySchedules,
  });
}
