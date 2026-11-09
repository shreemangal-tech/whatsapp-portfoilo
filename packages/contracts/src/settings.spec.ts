import { describe, expect, it } from 'vitest';

import {
  createTeamMemberSchema,
  teamMemberSchema,
  testWhatsappConnectionSchema,
  whatsappConnectionSchema,
} from './settings.js';

describe('settings contracts', () => {
  it('staff temporary passwords fit the login and forced-change limit', () => {
    const receptionist = {
      role: 'RECEPTIONIST',
      email: 'synthetic@example.invalid',
      name: 'Synthetic staff',
      initialPassword: 'x'.repeat(128),
    };
    const doctor = {
      role: 'DOCTOR',
      doctorId: crypto.randomUUID(),
      loginId: 'doctor.test@clinic',
      initialPassword: 'x'.repeat(128),
    };
    for (const input of [receptionist, doctor]) {
      expect(createTeamMemberSchema.safeParse(input).success).toBe(true);
      expect(
        createTeamMemberSchema.safeParse({
          ...input,
          initialPassword: 'x'.repeat(129),
        }).success,
      ).toBe(false);
    }
  });
  it('never accepts provider secrets in connection responses', () => {
    const result = whatsappConnectionSchema.safeParse({
      configured: true,
      id: crypto.randomUUID(),
      provider: 'META',
      wabaId: '123',
      phoneNumberId: '456',
      displayPhoneNumber: '+14155550123',
      businessAccountName: null,
      connectionStatus: 'CONNECTED',
      ready: true,
      readinessReasons: [],
      credentialsStatus: 'VALIDATED',
      assetsStatus: 'VALIDATED',
      subscriptionStatus: 'SUBSCRIBED',
      phoneRegistrationStatus: 'REGISTERED',
      credentialsValidatedAt: null,
      assetsValidatedAt: null,
      callbackVerifiedAt: null,
      subscriptionUpdatedAt: null,
      phoneRegisteredAt: null,
      lastWebhookAt: null,
      hasRecentWebhook: false,
      lastSuccessfulOutboundAt: null,
      hasSuccessfulOutbound: false,
      lastErrorCode: null,
      lastErrorAt: null,
      disconnectedAt: null,
      templateCount: 0,
      approvedTemplateCount: 0,
      lastTemplateSyncAt: null,
      accessToken: 'must-not-be-returned',
      registrationPin: 'must-not-be-returned',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).not.toHaveProperty('accessToken');
      expect(result.data).not.toHaveProperty('registrationPin');
    }
  });

  it('requires clinic-owned UUID references for a connection test', () => {
    expect(
      testWhatsappConnectionSchema.safeParse({
        conversationId: 'not-an-id',
        templateId: crypto.randomUUID(),
      }).success,
    ).toBe(false);
  });

  it('limits delegated roles to admin and receptionist', () => {
    expect(
      createTeamMemberSchema.safeParse({
        email: 'owner@example.test',
        name: 'Another Owner',
        role: 'OWNER',
      }).success,
    ).toBe(false);
  });

  it('accepts additive initial-password metadata on a created team member', () => {
    const member = {
      createdAt: new Date().toISOString(),
      doctorProfile: null,
      email: 'staff@example.test',
      id: crypto.randomUUID(),
      initialPasswordApplied: true,
      loginId: null,
      mustChangePassword: true,
      name: 'Staff Member',
      role: 'RECEPTIONIST',
      status: 'ACTIVE',
      userId: crypto.randomUUID(),
    };
    expect(teamMemberSchema.parse(member)).toEqual(member);
  });

  it('represents a doctor staff identity without treating its login ID as email', () => {
    expect(
      teamMemberSchema.parse({
        createdAt: new Date().toISOString(),
        doctorProfile: {
          id: '22222222-2222-4222-8222-222222222222',
          isActive: true,
          name: 'Doctor Staff Member',
        },
        email: null,
        id: crypto.randomUUID(),
        loginId: 'doctor@clinic-slug',
        mustChangePassword: true,
        name: 'Doctor Staff Member',
        role: 'DOCTOR',
        status: 'ACTIVE',
        userId: crypto.randomUUID(),
      }),
    ).toMatchObject({ email: null, loginId: 'doctor@clinic-slug' });
  });

  it('requires a doctor profile and clinic login ID for Doctor staff', () => {
    expect(
      createTeamMemberSchema.parse({
        doctorId: '22222222-2222-4222-8222-222222222222',
        initialPassword: 'temporary-password',
        loginId: 'Dr.Sharma@Clinic12',
        role: 'DOCTOR',
      }),
    ).toMatchObject({ loginId: 'dr.sharma@clinic12', role: 'DOCTOR' });
    expect(
      createTeamMemberSchema.safeParse({
        initialPassword: 'temporary-password',
        loginId: 'doctor@clinic12',
        role: 'DOCTOR',
      }).success,
    ).toBe(false);
  });
});
