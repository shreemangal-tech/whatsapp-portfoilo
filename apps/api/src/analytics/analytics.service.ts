import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';

import {
  appointmentAnalyticsSchema,
  countsForAppointmentStatuses,
  dashboardAnalyticsSchema,
  ownerDashboardOverviewSchema,
  type AnalyticsCounts,
  type AppointmentAnalytics,
  type AppointmentStatus,
  type DashboardAnalytics,
  type OwnerDashboardOverview,
} from '@clinic/contracts';

import { DatabaseService } from '../database/database.service.js';
import { invalidAnalyticsRange } from './analytics.errors.js';

type Status = AppointmentStatus;
interface Group {
  status: Status;
  _count: { _all: number };
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly database: DatabaseService) {}

  async dashboard(clinicId: string, date: string): Promise<DashboardAnalytics> {
    const timezone = await this.timezone(clinicId);
    const start = DateTime.fromISO(date, { zone: timezone }).startOf('day');
    const end = start.plus({ days: 1 });
    if (!start.isValid) throw invalidAnalyticsRange();
    const upcomingFrom = DateTime.now().setZone(timezone);

    const [groups, handoffWaiting, upcoming, conversations, failures] =
      await Promise.all([
        this.database.client.appointment.groupBy({
          by: ['status'],
          _count: { _all: true },
          where: {
            clinicId,
            OR: [
              {
                bookingMode: 'TIME_SLOT',
                startAt: { gte: start.toJSDate(), lt: end.toJSDate() },
              },
              {
                bookingMode: 'TOKEN_QUEUE',
                tokenQueueEntry: {
                  is: {
                    queueSession: {
                      localDate: {
                        gte: new Date(`${date}T00:00:00.000Z`),
                        lt: new Date(
                          Date.parse(`${date}T00:00:00.000Z`) +
                            24 * 60 * 60 * 1000,
                        ),
                      },
                    },
                  },
                },
              },
            ],
          },
        }),
        this.database.client.conversation.count({
          where: {
            clinicId,
            handoffRequestedAt: { not: null },
            mode: 'HUMAN',
            status: 'OPEN',
            takenOverAt: null,
          },
        }),
        this.database.client.appointment.findMany({
          include: {
            doctor: { select: { name: true } },
            patient: { select: { name: true, whatsappE164: true } },
            service: { select: { name: true } },
            tokenQueueEntry: {
              include: {
                queueSession: {
                  select: {
                    endsAt: true,
                    startsAt: true,
                    status: true,
                    timezone: true,
                  },
                },
              },
            },
          },
          orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
          take: 5,
          where: {
            clinicId,
            OR: [
              {
                bookingMode: 'TIME_SLOT',
                startAt: { gte: upcomingFrom.toJSDate() },
              },
              {
                bookingMode: 'TOKEN_QUEUE',
                tokenQueueEntry: {
                  is: {
                    queueSession: { endsAt: { gte: upcomingFrom.toJSDate() } },
                  },
                },
              },
            ],
            status: { in: ['HELD', 'CONFIRMED'] },
          },
        }),
        this.database.client.conversation.findMany({
          include: {
            messages: {
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              select: { textBody: true },
              take: 1,
            },
            patient: { select: { name: true, whatsappE164: true } },
          },
          orderBy: [
            { lastMessageAt: { sort: 'desc', nulls: 'last' } },
            { updatedAt: 'desc' },
          ],
          take: 5,
          where: {
            clinicId,
            lastMessageAt: { gte: start.toJSDate(), lt: end.toJSDate() },
          },
        }),
        this.database.client.message.findMany({
          include: {
            conversation: {
              include: {
                patient: { select: { name: true, whatsappE164: true } },
              },
            },
          },
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          take: 5,
          where: {
            clinicId,
            createdAt: { gte: start.toJSDate(), lt: end.toJSDate() },
            direction: 'OUTBOUND',
            OR: [{ status: 'FAILED' }, { outboundSendState: 'UNCERTAIN' }],
          },
        }),
      ]);

    return dashboardAnalyticsSchema.parse({
      date,
      timezone,
      counts: this.counts(groups),
      handoffWaiting,
      upcomingAppointments: upcoming.map((item) => ({
        id: item.id,
        bookingMode: item.bookingMode,
        bookingReference: item.bookingReference,
        startAt: item.startAt.toISOString(),
        endAt: item.endAt.toISOString(),
        status: item.status,
        patientName: item.patient.name,
        patientPhone: item.patient.whatsappE164,
        doctorName: item.doctor.name,
        serviceName: item.service?.name ?? null,
        tokenQueue:
          item.tokenQueueEntry === null
            ? null
            : {
                queueSessionId: item.tokenQueueEntry.queueSessionId,
                session: {
                  endsAt:
                    item.tokenQueueEntry.queueSession.endsAt.toISOString(),
                  startsAt:
                    item.tokenQueueEntry.queueSession.startsAt.toISOString(),
                  status: item.tokenQueueEntry.queueSession.status,
                  timezone: item.tokenQueueEntry.queueSession.timezone,
                },
                status: item.tokenQueueEntry.status,
                tokenNumber: item.tokenQueueEntry.tokenNumber,
              },
      })),
      recentConversations: conversations.map((item) => ({
        id: item.id,
        patientName: item.patient.name,
        patientPhone: item.patient.whatsappE164,
        mode: item.mode,
        handling:
          item.mode === 'BOT'
            ? 'BOT_ACTIVE'
            : item.handoffRequestedAt !== null && item.takenOverAt === null
              ? 'NEEDS_STAFF'
              : 'STAFF_HANDLING',
        unreadCount: item.unreadCount,
        lastMessageAt: item.lastMessageAt?.toISOString() ?? null,
        lastMessagePreview: item.messages[0]?.textBody ?? null,
      })),
      messageFailures: failures.map((item) => ({
        id: item.id,
        conversationId: item.conversationId,
        patientName: item.conversation.patient.name,
        patientPhone: item.conversation.patient.whatsappE164,
        failureCode: item.failureCode,
        failureMessage: item.failureMessage,
        createdAt: item.createdAt.toISOString(),
      })),
    });
  }

  async ownerOverview(clinicId: string): Promise<OwnerDashboardOverview> {
    const [
      clinic,
      activeServices,
      doctors,
      activeStaff,
      connection,
      templates,
    ] = await Promise.all([
      this.database.client.clinic.findUniqueOrThrow({
        select: {
          addressLine1: true,
          currency: true,
          name: true,
          openingHours: { select: { id: true }, take: 1 },
          phone: true,
          timezone: true,
        },
        where: { id: clinicId },
      }),
      this.database.client.service.count({
        where: { clinicId, isActive: true },
      }),
      this.database.client.doctor.findMany({
        select: {
          id: true,
          schedules: {
            select: { id: true },
            take: 1,
            where: { isActive: true },
          },
          services: {
            select: { serviceId: true },
            take: 1,
            where: { service: { isActive: true } },
          },
        },
        where: { clinicId, isActive: true },
      }),
      this.database.client.clinicUser.count({
        where: {
          clinicId,
          role: { in: ['ADMIN', 'RECEPTIONIST'] },
          status: 'ACTIVE',
        },
      }),
      this.database.client.whatsAppConnection.findUnique({
        select: {
          assetsStatus: true,
          callbackVerifiedAt: true,
          connectionStatus: true,
          credentialsStatus: true,
          displayPhoneNumber: true,
          lastSuccessfulOutboundAt: true,
          lastWebhookAt: true,
          subscriptionStatus: true,
        },
        where: { clinicId },
      }),
      this.database.client.messageTemplate.findMany({
        select: { category: true, purpose: true },
        where: {
          approvalStatus: 'APPROVED',
          clinicId,
          isActive: true,
          provider: 'META',
        },
      }),
    ]);

    const readyDoctors = doctors.filter(
      ({ schedules, services }) => schedules.length > 0 && services.length > 0,
    ).length;
    const whatsappConfigured =
      connection !== null &&
      connection.connectionStatus !== 'DISABLED' &&
      connection.connectionStatus !== 'NOT_CONFIGURED';
    const whatsappReady =
      connection !== null &&
      whatsappConfigured &&
      connection.credentialsStatus === 'VALIDATED' &&
      connection.assetsStatus === 'VALIDATED' &&
      connection.callbackVerifiedAt !== null &&
      connection.subscriptionStatus === 'SUBSCRIBED';
    const utilityTemplates = templates.filter(
      ({ category }) => category?.toUpperCase() === 'UTILITY',
    );
    const reminderReady = utilityTemplates.some(
      ({ purpose }) => purpose === 'APPOINTMENT_REMINDER',
    );
    const staffFollowUpReady = utilityTemplates.some(
      ({ purpose }) => purpose === 'PATIENT_CONTACT',
    );
    const clinicDetailsReady =
      clinic.name.trim() !== '' &&
      clinic.timezone.trim() !== '' &&
      clinic.currency.trim() !== '' &&
      (clinic.phone?.trim().length ?? 0) > 0 &&
      (clinic.addressLine1?.trim().length ?? 0) > 0;

    return ownerDashboardOverviewSchema.parse({
      setup: {
        clinicDetails: clinicDetailsReady,
        clinicHours: clinic.openingHours.length > 0,
        services: activeServices > 0,
        doctors: readyDoctors > 0,
        whatsapp: whatsappReady,
        staff: activeStaff > 0,
      },
      counts: {
        activeDoctors: doctors.length,
        readyDoctors,
        activeServices,
        activeStaff,
      },
      whatsapp: {
        configured: whatsappConfigured,
        ready: whatsappReady,
        status:
          connection === null ||
          connection.connectionStatus === 'NOT_CONFIGURED'
            ? null
            : connection.connectionStatus,
        displayPhoneNumber: connection?.displayPhoneNumber ?? null,
        approvedTemplateCount: templates.length,
        lastWebhookAt: connection?.lastWebhookAt?.toISOString() ?? null,
        lastSuccessfulOutboundAt:
          connection?.lastSuccessfulOutboundAt?.toISOString() ?? null,
      },
      messages: {
        reminderReady,
        staffFollowUpReady,
      },
    });
  }

  async appointments(
    clinicId: string,
    from: string,
    to: string,
  ): Promise<AppointmentAnalytics> {
    const timezone = await this.timezone(clinicId);
    const start = DateTime.fromISO(from, { zone: timezone }).startOf('day');
    const last = DateTime.fromISO(to, { zone: timezone }).startOf('day');
    const dayCount = Math.floor(last.diff(start, 'days').days) + 1;
    if (!start.isValid || !last.isValid || dayCount < 1 || dayCount > 366) {
      throw invalidAnalyticsRange();
    }
    const records = await this.database.client.appointment.findMany({
      select: { startAt: true, status: true },
      where: {
        clinicId,
        startAt: {
          gte: start.toJSDate(),
          lt: last.plus({ days: 1 }).toJSDate(),
        },
      },
    });
    const perDay = new Map<string, Map<Status, number>>();
    for (const record of records) {
      const localDate = DateTime.fromJSDate(record.startAt, {
        zone: timezone,
      }).toISODate();
      if (localDate === null) continue;
      const statuses = perDay.get(localDate) ?? new Map<Status, number>();
      statuses.set(record.status, (statuses.get(record.status) ?? 0) + 1);
      perDay.set(localDate, statuses);
    }
    const totalsByStatus = new Map<Status, number>();
    for (const record of records) {
      totalsByStatus.set(
        record.status,
        (totalsByStatus.get(record.status) ?? 0) + 1,
      );
    }
    return appointmentAnalyticsSchema.parse({
      from,
      to,
      timezone,
      totals: this.countsFromMap(totalsByStatus),
      days: Array.from({ length: dayCount }, (_, offset) => {
        const date = start.plus({ days: offset }).toFormat('yyyy-MM-dd');
        return { date, counts: this.countsFromMap(perDay.get(date)) };
      }),
    });
  }

  private async timezone(clinicId: string): Promise<string> {
    const clinic = await this.database.client.clinic.findUniqueOrThrow({
      select: { timezone: true },
      where: { id: clinicId },
    });
    return clinic.timezone;
  }

  private counts(groups: Group[]): AnalyticsCounts {
    return this.countsFromMap(
      new Map(groups.map((group) => [group.status, group._count._all])),
    );
  }

  private countsFromMap(values?: Map<Status, number>): AnalyticsCounts {
    return countsForAppointmentStatuses(values);
  }
}
