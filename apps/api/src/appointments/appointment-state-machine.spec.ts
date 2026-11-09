import { describe, expect, it } from 'vitest';

import {
  canRescheduleAppointment,
  canTransitionAppointment,
} from './appointment-state-machine.js';

describe('appointment state machine', () => {
  it('allows only active appointments to be cancelled or rescheduled', () => {
    expect(canTransitionAppointment('HELD', 'CANCELLED')).toBe(true);
    expect(canTransitionAppointment('CONFIRMED', 'CANCELLED')).toBe(true);
    expect(canRescheduleAppointment('HELD')).toBe(true);
    expect(canRescheduleAppointment('CANCELLED')).toBe(false);
  });

  it('keeps terminal states terminal', () => {
    expect(canTransitionAppointment('CANCELLED', 'CONFIRMED')).toBe(false);
    expect(canTransitionAppointment('COMPLETED', 'CANCELLED')).toBe(false);
    expect(canTransitionAppointment('NO_SHOW', 'CONFIRMED')).toBe(false);
  });

  it('allows confirmation only from held and completion/no-show from confirmed', () => {
    expect(canTransitionAppointment('HELD', 'CONFIRMED')).toBe(true);
    expect(canTransitionAppointment('CONFIRMED', 'COMPLETED')).toBe(true);
    expect(canTransitionAppointment('CONFIRMED', 'NO_SHOW')).toBe(true);
    expect(canTransitionAppointment('HELD', 'COMPLETED')).toBe(false);
  });
});
