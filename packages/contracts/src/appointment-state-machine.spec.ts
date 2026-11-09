import { describe, expect, it } from 'vitest';
import { appointmentStatusSchema } from './appointment.js';
import {
  canTransitionAppointment,
  canRescheduleAppointment,
} from './appointment-state-machine.js';

describe('shared appointment lifecycle', () => {
  it('checks every state pair against the deterministic transition graph', () => {
    const allowed = new Set([
      'HELD:CONFIRMED',
      'HELD:CANCELLED',
      'CONFIRMED:CANCELLED',
      'CONFIRMED:COMPLETED',
      'CONFIRMED:NO_SHOW',
    ]);
    for (const from of appointmentStatusSchema.options)
      for (const to of appointmentStatusSchema.options)
        expect(canTransitionAppointment(from, to)).toBe(
          allowed.has(`${from}:${to}`),
        );
  });
  it('reschedules only held or confirmed appointments', () => {
    for (const status of appointmentStatusSchema.options)
      expect(canRescheduleAppointment(status)).toBe(
        status === 'HELD' || status === 'CONFIRMED',
      );
  });
});
