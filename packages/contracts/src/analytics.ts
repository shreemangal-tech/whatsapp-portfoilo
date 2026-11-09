import { z } from 'zod';

import {
  appointmentStatusSchema,
  type AppointmentStatus,
} from './appointment.js';
import {
  appointmentBookingModeSchema,
  tokenQueueAppointmentPresentationSchema,
} from './token-queue.js';

export const analyticsCountsSchema = z.object({
  total: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  confirmed: z.number().int().nonnegative(),
  cancelled: z.number().int().nonnegative(),
  completed: z.number().int().nonnegative(),
  noShow: z.number().int().nonnegative(),
});
export const dashboardAnalyticsQuerySchema = z.strictObject({
  date: z.iso.date(),
});
export const appointmentAnalyticsQuerySchema = z.strictObject({
  from: z.iso.date(),
  to: z.iso.date(),
});

export const dashboardAppointmentSchema = z.object({
  id: z.uuid(),
  bookingMode: appointmentBookingModeSchema,
  tokenQueue: tokenQueueAppointmentPresentationSchema,
  bookingReference: z.string(),
  startAt: z.iso.datetime(),
  endAt: z.iso.datetime(),
  status: appointmentStatusSchema,
  patientName: z.string().nullable(),
  patientPhone: z.string(),
  doctorName: z.string(),
  serviceName: z.string().nullable(),
});

export const dashboardConversationHandlingSchema = z.enum([
  'BOT_ACTIVE',
  'NEEDS_STAFF',
  'STAFF_HANDLING',
]);

export const dashboardConversationSchema = z.object({
  id: z.uuid(),
  patientName: z.string().nullable(),
  patientPhone: z.string(),
  mode: z.enum(['BOT', 'HUMAN']),
  handling: dashboardConversationHandlingSchema,
  unreadCount: z.number().int().nonnegative(),
  lastMessageAt: z.iso.datetime().nullable(),
  lastMessagePreview: z.string().nullable(),
});

export const dashboardMessageFailureSchema = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  patientName: z.string().nullable(),
  patientPhone: z.string(),
  failureCode: z.string().nullable(),
  failureMessage: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

export const dashboardAnalyticsSchema = z.object({
  date: z.iso.date(),
  timezone: z.string().min(1),
  counts: analyticsCountsSchema,
  handoffWaiting: z.number().int().nonnegative(),
  upcomingAppointments: z.array(dashboardAppointmentSchema),
  recentConversations: z.array(dashboardConversationSchema),
  messageFailures: z.array(dashboardMessageFailureSchema),
});

export const ownerDashboardOverviewSchema = z.object({
  setup: z.object({
    clinicDetails: z.boolean(),
    clinicHours: z.boolean(),
    services: z.boolean(),
    doctors: z.boolean(),
    whatsapp: z.boolean(),
    staff: z.boolean(),
  }),
  counts: z.object({
    activeDoctors: z.number().int().nonnegative(),
    readyDoctors: z.number().int().nonnegative(),
    activeServices: z.number().int().nonnegative(),
    activeStaff: z.number().int().nonnegative(),
  }),
  whatsapp: z.object({
    configured: z.boolean(),
    ready: z.boolean(),
    status: z.enum(['PENDING', 'CONNECTED', 'ERROR', 'DISABLED']).nullable(),
    displayPhoneNumber: z.string().nullable(),
    approvedTemplateCount: z.number().int().nonnegative(),
    lastWebhookAt: z.iso.datetime().nullable(),
    lastSuccessfulOutboundAt: z.iso.datetime().nullable(),
  }),
  messages: z.object({
    reminderReady: z.boolean(),
    staffFollowUpReady: z.boolean(),
  }),
});

export const appointmentAnalyticsDaySchema = z.object({
  date: z.iso.date(),
  counts: analyticsCountsSchema,
});

export const appointmentAnalyticsSchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  timezone: z.string().min(1),
  totals: analyticsCountsSchema,
  days: z.array(appointmentAnalyticsDaySchema),
});

export type AnalyticsCounts = z.infer<typeof analyticsCountsSchema>;
/** Shared SQL/Firestore presentation of the same appointment lifecycle states. */
export function countsForAppointmentStatuses(
  values?: ReadonlyMap<AppointmentStatus, number>,
): AnalyticsCounts {
  const pending = values?.get('HELD') ?? 0;
  const confirmed = values?.get('CONFIRMED') ?? 0;
  const cancelled = values?.get('CANCELLED') ?? 0;
  const completed = values?.get('COMPLETED') ?? 0;
  const noShow = values?.get('NO_SHOW') ?? 0;
  return {
    total: pending + confirmed + cancelled + completed + noShow,
    pending,
    confirmed,
    cancelled,
    completed,
    noShow,
  };
}
export type DashboardAnalytics = z.infer<typeof dashboardAnalyticsSchema>;
export type DashboardConversationHandling = z.infer<
  typeof dashboardConversationHandlingSchema
>;
export type OwnerDashboardOverview = z.infer<
  typeof ownerDashboardOverviewSchema
>;
export type AppointmentAnalytics = z.infer<typeof appointmentAnalyticsSchema>;
