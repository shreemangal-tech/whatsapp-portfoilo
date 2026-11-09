import { describe, expect, it } from 'vitest';

import {
  appointmentListQuerySchema,
  createAppointmentSchema,
  doctorAppointmentListQuerySchema,
  doctorAppointmentTransitionSchema,
} from './appointment.js';

describe('appointment contracts', () => {
  it('keeps Doctor own selectors/statuses restricted while preserving page and date policy', () => {
    expect(doctorAppointmentListQuerySchema.parse({}).limit).toBe(100);
    expect(
      doctorAppointmentListQuerySchema.safeParse({
        doctorId: '11111111-1111-4111-8111-111111111111',
      }).success,
    ).toBe(false);
    expect(
      doctorAppointmentListQuerySchema.safeParse({
        dateFrom: '2026-10-22',
        dateTo: '2026-10-20',
      }).success,
    ).toBe(false);
    expect(
      doctorAppointmentTransitionSchema.parse({ status: 'NO_SHOW' }).status,
    ).toBe('NO_SHOW');
    expect(
      doctorAppointmentTransitionSchema.safeParse({ status: 'CONFIRMED' })
        .success,
    ).toBe(false);
    expect(
      doctorAppointmentTransitionSchema.safeParse({
        status: 'COMPLETED',
        doctorId: '11111111-1111-4111-8111-111111111111',
      }).success,
    ).toBe(false);
  });
  it('requires owned-resource identifiers and an absolute start instant', () => {
    expect(
      createAppointmentSchema.safeParse({
        doctorId: 'not-an-id',
        patientId: 'also-not-an-id',
        startAt: '2026-08-10T09:00:00',
      }).success,
    ).toBe(false);
  });

  it('requires a service for every new appointment', () => {
    expect(
      createAppointmentSchema.safeParse({
        doctorId: '11111111-1111-4111-8111-111111111111',
        patientId: '22222222-2222-4222-8222-222222222222',
        startAt: '2026-08-10T09:00:00.000Z',
      }).success,
    ).toBe(false);
  });

  it('rejects a reversed local-date filter range', () => {
    expect(
      appointmentListQuerySchema.safeParse({
        dateFrom: '2026-08-11',
        dateTo: '2026-08-10',
      }).success,
    ).toBe(false);
  });

  it('uses a small page and rejects oversized appointment requests', () => {
    expect(appointmentListQuerySchema.parse({}).limit).toBe(100);
    expect(appointmentListQuerySchema.safeParse({ limit: 101 }).success).toBe(
      false,
    );
  });
});
