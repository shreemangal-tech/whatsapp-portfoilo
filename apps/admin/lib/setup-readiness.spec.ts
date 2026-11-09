import { describe, expect, it } from 'vitest';

import type {
  ClinicProfile,
  Doctor,
  Service,
  TeamMember,
  WhatsappConnection,
} from '@clinic/contracts';

import { setupReadiness } from './setup-readiness';

const profile = {
  addressLine1: '1 Main Street',
  currency: 'INR',
  name: 'Example Clinic',
  openingHours: [{ weekday: 1 }],
  phone: '+911234567890',
  timezone: 'Asia/Kolkata',
} as ClinicProfile;

const service = {
  doctors: [],
  id: '11111111-1111-4111-8111-111111111111',
  isActive: true,
} as unknown as Service;

const doctor = {
  bookingReady: true,
  id: '22222222-2222-4222-8222-222222222222',
  isActive: true,
  services: [{ id: service.id }],
  weeklyScheduleCount: 1,
} as unknown as Doctor;

describe('setupReadiness', () => {
  it('requires a non-owner staff member and a genuinely bookable doctor', () => {
    const readiness = setupReadiness({
      connection: { ready: true } as WhatsappConnection,
      doctors: [doctor],
      profile,
      services: [service],
      team: [{ role: 'OWNER', status: 'ACTIVE' } as TeamMember],
    });

    expect(readiness).toEqual({
      clinicDetails: true,
      clinicHours: true,
      doctors: true,
      services: true,
      staff: false,
      whatsapp: true,
    });
  });

  it('does not call a doctor ready without a schedule and active service', () => {
    const readiness = setupReadiness({
      connection: null,
      doctors: [{ ...doctor, weeklyScheduleCount: 0 }],
      profile,
      services: [{ ...service, isActive: false }],
      team: [{ role: 'RECEPTIONIST', status: 'ACTIVE' } as TeamMember],
    });

    expect(readiness.doctors).toBe(false);
    expect(readiness.services).toBe(false);
    expect(readiness.staff).toBe(true);
    expect(readiness.whatsapp).toBe(false);
  });
});
