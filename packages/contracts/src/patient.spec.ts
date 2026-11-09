import { describe, expect, it } from 'vitest';

import { patientDetailSchema, patientSummarySchema } from './patient.js';

describe('patient contracts', () => {
  it('accepts an appointment-operations-only patient summary', () => {
    expect(
      patientSummarySchema.parse({
        appointmentCount: 2,
        email: null,
        firstSeenAt: '2026-08-08T01:00:00.000Z',
        id: '44444444-4444-4444-8444-444444444444',
        lastAppointmentAt: null,
        lastDoctor: null,
        lastSeenAt: '2026-08-08T02:00:00.000Z',
        name: 'Test Patient',
        nextAppointmentAt: null,
        status: 'ACTIVE',
        whatsappE164: '+14155550199',
      }),
    ).not.toHaveProperty('clinicalNotes');
  });

  it('accepts a privacy-bounded patient detail and appointment history', () => {
    const detail = patientDetailSchema.parse({
      appointmentCount: 0,
      conversationId: null,
      doctorsSeen: [],
      email: null,
      firstSeenAt: '2026-08-08T01:00:00.000Z',
      id: '44444444-4444-4444-8444-444444444444',
      lastAppointmentAt: null,
      lastDoctor: null,
      lastSeenAt: '2026-08-08T02:00:00.000Z',
      name: 'Test Patient',
      nextAppointmentAt: null,
      previousAppointments: [],
      servicesUsed: [],
      status: 'ACTIVE',
      upcomingAppointments: [],
      whatsappE164: '+14155550199',
    });
    expect(detail).not.toHaveProperty('diagnosis');
    expect(detail).not.toHaveProperty('clinicalNotes');
  });
});
