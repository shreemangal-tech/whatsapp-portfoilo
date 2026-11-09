import { describe, expect, it } from 'vitest';
import {
  clinicPermissionValues,
  planFeatureKeyValues,
} from '@clinic/contracts';
import { clinicAccess } from './clinic-access';

describe('clinic workspace access', () => {
  it('keeps read-only permissions read-only on a full plan', () => {
    expect(
      clinicAccess(
        [
          'APPOINTMENT_READ',
          'CONVERSATION_READ',
          'PATIENT_READ',
          'TOKEN_QUEUE_READ',
        ],
        planFeatureKeyValues,
      ),
    ).toMatchObject({
      book: false,
      appointmentsWrite: false,
      patientWrite: false,
      conversationWrite: false,
      queueWrite: false,
      queueRead: true,
    });
  });
  it('does not let owner permissions bypass excluded plan features', () => {
    expect(
      clinicAccess(clinicPermissionValues, ['appointments']),
    ).toMatchObject({
      doctors: false,
      book: false,
      appointmentsWrite: true,
      queueRead: false,
    });
  });
  it('requires each booking dependency and keeps patient creation and queue actions separate', () => {
    const permissions = [
      'APPOINTMENT_WRITE',
      'DOCTOR_READ',
      'SERVICE_READ',
      'PATIENT_READ',
      'SCHEDULE_READ',
    ] as const;
    expect(clinicAccess(permissions, planFeatureKeyValues)).toMatchObject({
      book: true,
      patientWrite: false,
      queueWrite: false,
    });
    for (const omitted of permissions)
      expect(
        clinicAccess(
          permissions.filter((value) => value !== omitted),
          planFeatureKeyValues,
        ).book,
      ).toBe(false);
  });
  it('keeps doctor editing separate from schedule editing', () => {
    expect(
      clinicAccess(['DOCTOR_WRITE', 'SCHEDULE_READ'], planFeatureKeyValues),
    ).toMatchObject({ schedule: true, scheduleWrite: false });
  });
});
