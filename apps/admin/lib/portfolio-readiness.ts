import {
  hasInvalidBookingNoticeWindow,
  longestBookableShiftMinutes,
  type BusinessBookingPolicy,
  type WhatsappConnection,
} from '@clinic/contracts';

export type PortfolioSetupTarget =
  'business' | 'assistant' | 'booking' | 'whatsapp';

export interface BookingReadiness {
  ready: boolean;
  label: string;
  detail: string;
  action: string | null;
}

/** Never use a saved policy as proof that customers can actually book. */
export function bookingReadiness(
  policy: BusinessBookingPolicy | null,
): BookingReadiness {
  if (!policy) {
    return {
      ready: false,
      label: 'Not checked',
      detail: 'Booking settings are unavailable.',
      action: 'Review availability',
    };
  }
  if (policy.mode === 'REQUEST_ONLY') {
    return {
      ready: true,
      label: 'Inquiries only',
      detail: 'Meeting bookings are intentionally disabled.',
      action: null,
    };
  }
  const activeTypes = policy.meetingTypes.filter((type) => type.active);
  if (activeTypes.length === 0) {
    return {
      ready: false,
      label: 'Setup needed',
      detail: 'Add an active meeting type before customers can book.',
      action: 'Add meeting type',
    };
  }
  if (hasInvalidBookingNoticeWindow(policy)) {
    return {
      ready: false,
      label: 'Setup needed',
      detail: 'Minimum notice is longer than your booking window.',
      action: 'Adjust notice rules',
    };
  }
  const longestAvailable = longestBookableShiftMinutes(policy.weeklyHours);
  if (longestAvailable <= 0) {
    return {
      ready: false,
      label: 'Setup needed',
      detail: 'Set working hours to allow meeting bookings.',
      action: 'Set working hours',
    };
  }
  const shortestMeeting = Math.min(
    ...activeTypes.map((type) => type.durationMinutes),
  );
  const minimumWindow =
    shortestMeeting + policy.bufferBeforeMinutes + policy.bufferAfterMinutes;
  if (longestAvailable < minimumWindow) {
    return {
      ready: false,
      label: 'Setup needed',
      detail:
        'Working hours are too short for any active meeting type and its buffers.',
      action: 'Extend working hours',
    };
  }
  return {
    ready: true,
    label: 'Bookable',
    detail:
      policy.mode === 'OWNER_APPROVAL'
        ? 'Meeting requests await your approval.'
        : 'Available meetings confirm instantly.',
    action: null,
  };
}

export function whatsappReady(connection: WhatsappConnection | null): boolean {
  return connection?.connectionStatus === 'CONNECTED' && connection.ready;
}
