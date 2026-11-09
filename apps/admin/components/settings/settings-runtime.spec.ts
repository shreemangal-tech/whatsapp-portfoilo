import { describe, expect, it } from 'vitest';

import type { ClinicProfile } from '@clinic/contracts';

import {
  buildClinicProfilePatch,
  copyMondayHours,
  formatLeadTime,
  openingHoursEqual,
  profileDraft,
  validateOpeningHours,
  whatsappOwnerState,
} from './settings-runtime';

const profile: ClinicProfile = {
  addressLine1: '1 Main Street',
  addressLine2: null,
  city: 'Delhi',
  country: 'IN',
  currency: 'INR',
  defaultBookingHorizonDays: 30,
  defaultLeadTimeMinutes: 60,
  email: 'clinic@example.com',
  id: '11111111-1111-4111-8111-111111111111',
  latitude: null,
  longitude: null,
  name: 'Clinic',
  openingHours: [],
  phone: '+911234567890',
  postalCode: '110001',
  reminder24HourEnabled: false,
  reminder2HourEnabled: false,
  slug: 'clinic',
  state: 'Delhi',
  status: 'ACTIVE',
  timezone: 'Asia/Kolkata',
  updatedAt: '2026-08-12T08:00:00.000Z',
};

describe('settings runtime', () => {
  it('builds only changed clinic profile fields', () => {
    const draft = profileDraft(profile);
    draft.phone = ' +911111111111 ';
    draft.email = 'CLINIC@EXAMPLE.COM';
    const patch = buildClinicProfilePatch(profile, draft);
    expect(patch).toEqual({
      phone: '+911111111111',
    });
  });

  it('normalizes opening hours before comparing them', () => {
    expect(
      openingHoursEqual(
        [
          { endLocalTime: '17:00', startLocalTime: '09:00', weekday: 2 },
          { endLocalTime: '17:00', startLocalTime: '09:00', weekday: 1 },
        ],
        [
          { endLocalTime: '17:00', startLocalTime: '09:00', weekday: 1 },
          { endLocalTime: '17:00', startLocalTime: '09:00', weekday: 2 },
        ],
      ),
    ).toBe(true);
  });

  it('blocks invalid and overlapping clinic opening hours', () => {
    expect(
      validateOpeningHours([
        { endLocalTime: '12:00', startLocalTime: '09:00', weekday: 1 },
        { endLocalTime: '13:00', startLocalTime: '11:00', weekday: 1 },
      ]),
    ).toEqual([{ message: 'Opening periods cannot overlap.', weekday: 1 }]);
    expect(
      validateOpeningHours([
        { endLocalTime: '09:00', startLocalTime: '09:00', weekday: 2 },
      ]),
    ).toEqual([
      { message: 'Opening time must be before closing time.', weekday: 2 },
    ]);
  });

  it('copies Monday hours without changing unrelated days', () => {
    expect(
      copyMondayHours(
        [
          { endLocalTime: '13:00', startLocalTime: '09:00', weekday: 1 },
          { endLocalTime: '16:00', startLocalTime: '10:00', weekday: 6 },
        ],
        [2, 3],
      ),
    ).toEqual([
      { endLocalTime: '13:00', startLocalTime: '09:00', weekday: 1 },
      { endLocalTime: '13:00', startLocalTime: '09:00', weekday: 2 },
      { endLocalTime: '13:00', startLocalTime: '09:00', weekday: 3 },
      { endLocalTime: '16:00', startLocalTime: '10:00', weekday: 6 },
    ]);
  });

  it('uses owner-friendly lead-time labels', () => {
    expect(formatLeadTime(0)).toBe('No minimum notice');
    expect(formatLeadTime(180)).toBe('3 hours');
    expect(formatLeadTime(2_880)).toBe('2 days');
  });

  it('uses simple WhatsApp status language', () => {
    expect(whatsappOwnerState(null).title).toBe('Not connected');
    expect(
      whatsappOwnerState({
        approvedTemplateCount: 0,
        assetsStatus: 'VALIDATED',
        assetsValidatedAt: null,
        businessAccountName: null,
        callbackVerifiedAt: null,
        configured: true,
        connectionStatus: 'ERROR',
        credentialsStatus: 'VALIDATED',
        credentialsValidatedAt: null,
        disconnectedAt: null,
        displayPhoneNumber: '+911234567890',
        hasRecentWebhook: false,
        hasSuccessfulOutbound: false,
        id: '11111111-1111-4111-8111-111111111111',
        lastErrorAt: null,
        lastErrorCode: 'PROVIDER_AUTHENTICATION_FAILED',
        lastSuccessfulOutboundAt: null,
        lastTemplateSyncAt: null,
        lastWebhookAt: null,
        phoneNumberId: '123',
        phoneRegisteredAt: null,
        phoneRegistrationStatus: 'REGISTERED',
        provider: 'META',
        readinessReasons: ['credentials'],
        ready: false,
        subscriptionStatus: 'SUBSCRIBED',
        subscriptionUpdatedAt: null,
        templateCount: 0,
        wabaId: '456',
      }).title,
    ).toBe('Needs attention');
  });
});
