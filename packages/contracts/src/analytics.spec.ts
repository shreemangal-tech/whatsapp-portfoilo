import { describe, expect, it } from 'vitest';

import {
  dashboardAnalyticsSchema,
  countsForAppointmentStatuses,
  ownerDashboardOverviewSchema,
} from './analytics.js';

describe('analytics contracts', () => {
  it('counts lifecycle states consistently across persistence adapters', () => {
    expect(
      countsForAppointmentStatuses(
        new Map([
          ['HELD', 2],
          ['CONFIRMED', 3],
          ['CANCELLED', 4],
          ['COMPLETED', 5],
          ['NO_SHOW', 6],
        ]),
      ),
    ).toEqual({
      total: 20,
      pending: 2,
      confirmed: 3,
      cancelled: 4,
      completed: 5,
      noShow: 6,
    });
    expect(countsForAppointmentStatuses()).toEqual({
      total: 0,
      pending: 0,
      confirmed: 0,
      cancelled: 0,
      completed: 0,
      noShow: 0,
    });
  });
  it('requires non-negative operational counts', () => {
    const result = dashboardAnalyticsSchema.safeParse({
      date: '2026-08-08',
      timezone: 'America/Los_Angeles',
      counts: {
        total: 0,
        pending: -1,
        confirmed: 0,
        cancelled: 0,
        completed: 0,
        noShow: 0,
      },
      handoffWaiting: 0,
      upcomingAppointments: [],
      recentConversations: [],
      messageFailures: [],
    });
    expect(result.success).toBe(false);
  });

  it('requires an explicit conversation handling state', () => {
    const result = dashboardAnalyticsSchema.safeParse({
      date: '2026-08-08',
      timezone: 'Asia/Kolkata',
      counts: {
        total: 0,
        pending: 0,
        confirmed: 0,
        cancelled: 0,
        completed: 0,
        noShow: 0,
      },
      handoffWaiting: 1,
      upcomingAppointments: [],
      recentConversations: [
        {
          id: crypto.randomUUID(),
          patientName: 'Patient',
          patientPhone: '+911234567890',
          mode: 'HUMAN',
          handling: 'NEEDS_STAFF',
          unreadCount: 1,
          lastMessageAt: null,
          lastMessagePreview: null,
        },
      ],
      messageFailures: [],
    });
    expect(result.success).toBe(true);
  });

  it('keeps owner overview free of provider credentials', () => {
    const result = ownerDashboardOverviewSchema.safeParse({
      setup: {
        clinicDetails: true,
        clinicHours: true,
        services: true,
        doctors: true,
        whatsapp: true,
        staff: true,
      },
      counts: {
        activeDoctors: 2,
        readyDoctors: 2,
        activeServices: 3,
        activeStaff: 2,
      },
      whatsapp: {
        configured: true,
        ready: true,
        status: 'CONNECTED',
        displayPhoneNumber: '+911234567890',
        approvedTemplateCount: 2,
        lastWebhookAt: null,
        lastSuccessfulOutboundAt: null,
        accessToken: 'must-not-be-returned',
      },
      messages: {
        reminderReady: true,
        staffFollowUpReady: true,
      },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.whatsapp).not.toHaveProperty('accessToken');
    }
  });
});
