import { describe, expect, it } from 'vitest';

import type { OwnerDashboardOverview } from '@clinic/contracts';

import {
  conversationHandlingLabel,
  ownerMessageReadinessLabel,
  ownerSetupSummary,
  ownerWhatsappLabel,
} from './dashboard-runtime';

const overview: OwnerDashboardOverview = {
  setup: {
    clinicDetails: true,
    clinicHours: true,
    services: true,
    doctors: false,
    whatsapp: true,
    staff: true,
  },
  counts: {
    activeDoctors: 2,
    readyDoctors: 1,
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
  },
  messages: {
    reminderReady: true,
    staffFollowUpReady: false,
  },
};

describe('owner dashboard runtime', () => {
  it('finds the first incomplete owner setup item', () => {
    const summary = ownerSetupSummary(overview);
    expect(summary.completed).toBe(5);
    expect(summary.total).toBe(6);
    expect(summary.next?.label).toBe('Doctors');
  });

  it('distinguishes waiting handoffs from active staff handling', () => {
    expect(conversationHandlingLabel('NEEDS_STAFF')).toBe('Needs staff');
    expect(conversationHandlingLabel('STAFF_HANDLING')).toBe('Staff handling');
    expect(conversationHandlingLabel('BOT_ACTIVE')).toBe('Bot active');
  });

  it('uses simple owner-facing WhatsApp and message labels', () => {
    expect(ownerWhatsappLabel(overview)).toBe('Connected');
    expect(ownerMessageReadinessLabel(overview)).toBe(
      '1 message setup item remaining',
    );
  });
});
