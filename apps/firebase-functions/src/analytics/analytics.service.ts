import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { DateTime } from 'luxon';
import {
  appointmentAnalyticsSchema,
  dashboardAnalyticsSchema,
  ownerDashboardOverviewSchema,
  countsForAppointmentStatuses,
  dashboardAnalyticsQuerySchema as dashboardQuerySchema,
  appointmentAnalyticsQuerySchema,
  type AppointmentStatus,
} from '@clinic/contracts';
import { whatsappConnectionReadiness } from '@clinic/whatsapp';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { nativeClinicProfileSchema } from '../clinic/clinic-settings.service.js';
import { loadNativeCatalog } from '../catalog/catalog-reader.js';
import type { FirebaseTemplateCatalogueService } from '../whatsapp/template-catalogue.service.js';
import { BackendError } from '../errors.js';
import { AnalyticsReader, analyticsInconsistent } from './analytics-reader.js';

const invalid = () =>
  new BackendError(
    400,
    'INVALID_ANALYTICS_RANGE',
    'The analytics date range must be ordered and no longer than 366 days.',
  );

export class FirebaseAnalyticsService {
  constructor(
    readonly db: Firestore,
    readonly access: FirebaseAccessService,
    readonly templates: FirebaseTemplateCatalogueService,
    readonly now = () => new Date(),
  ) {}
  private async clinic(tx: ConditionalTransaction, cid: string) {
    const row = nativeClinicProfileSchema.parse(
      (await tx.get(this.db.doc('clinics/' + cid))).data(),
    );
    if (row.id !== cid) throw analyticsInconsistent();
    return row;
  }
  async dashboard(actor: FirebaseActor, cid: string, raw: unknown) {
    const parsed = dashboardQuerySchema.safeParse(raw);
    if (!parsed.success) throw invalid();
    const { date } = parsed.data;
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, cid, ['DASHBOARD_READ']);
      const clinic = await this.clinic(tx, cid);
      const start = DateTime.fromISO(date, { zone: clinic.timezone }).startOf(
        'day',
      );
      if (!start.isValid) throw invalid();
      const from = start.toUTC().toISO(),
        to = start.plus({ days: 1 }).toUTC().toISO();
      if (!from || !to) throw invalid();
      const reader = new AnalyticsReader(this.db, tx, cid);
      const [
        counts,
        handoffWaiting,
        upcomingAppointments,
        recentConversations,
        messageFailures,
      ] = await Promise.all([
        reader.dailyCounts(date, from, to),
        reader.handoffWaiting(),
        reader.upcoming(this.now().toISOString()),
        reader.conversations(from, to),
        reader.failures(from, to),
      ]);
      return dashboardAnalyticsSchema.parse({
        date,
        timezone: clinic.timezone,
        counts,
        handoffWaiting,
        upcomingAppointments,
        recentConversations,
        messageFailures,
      });
    });
  }
  async appointments(actor: FirebaseActor, cid: string, raw: unknown) {
    const parsed = appointmentAnalyticsQuerySchema.safeParse(raw);
    if (!parsed.success) throw invalid();
    const { from, to } = parsed.data;
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, cid, ['DASHBOARD_READ']);
      const clinic = await this.clinic(tx, cid);
      const start = DateTime.fromISO(from, { zone: clinic.timezone }).startOf(
          'day',
        ),
        last = DateTime.fromISO(to, { zone: clinic.timezone }).startOf('day');
      const days = Math.floor(last.diff(start, 'days').days) + 1;
      if (!start.isValid || !last.isValid || days < 1 || days > 366)
        throw invalid();
      const lower = start.toUTC().toISO(),
        upper = last.plus({ days: 1 }).toUTC().toISO();
      if (!lower || !upper) throw invalid();
      const totals = new Map<AppointmentStatus, number>(),
        daily = new Map<string, Map<AppointmentStatus, number>>();
      await new AnalyticsReader(this.db, tx, cid).history(
        lower,
        upper,
        (row) => {
          const date = DateTime.fromISO(row.startAt)
            .setZone(clinic.timezone)
            .toISODate();
          if (!date) throw analyticsInconsistent();
          const counts =
            daily.get(date) ?? new Map<AppointmentStatus, number>();
          counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
          daily.set(date, counts);
          totals.set(row.status, (totals.get(row.status) ?? 0) + 1);
        },
      );
      return appointmentAnalyticsSchema.parse({
        from,
        to,
        timezone: clinic.timezone,
        totals: countsForAppointmentStatuses(totals),
        days: Array.from({ length: days }, (_, i) => {
          const date = start.plus({ days: i }).toFormat('yyyy-MM-dd');
          return {
            date,
            counts: countsForAppointmentStatuses(daily.get(date)),
          };
        }),
      });
    });
  }
  async ownerOverview(actor: FirebaseActor, cid: string) {
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, cid, [
        'DASHBOARD_READ',
        'TEAM_MANAGE',
        'WHATSAPP_MANAGE',
      ]);
      const { view } = await loadNativeCatalog(this.db, tx, cid, this.now()),
        clinic = view.clinic;
      const [catalogue, activeStaff] = await Promise.all([
        this.templates.read(tx, cid),
        tx.count(
          this.db
            .collection(`clinics/${cid}/members`)
            .where('status', '==', 'ACTIVE')
            .where('role', 'in', ['ADMIN', 'RECEPTIONIST']),
          this.db.doc('clinics/' + cid),
        ),
      ]);
      const connection = catalogue.row;
      if (connection)
        await this.templates.connections.verifyClaims(tx, cid, connection);
      const doctors = [...view.doctors.values()].filter(
        (row) => row.isActive && row.deletedAt === null,
      );
      const activeServices = [...view.services.values()].filter(
        (row) => row.isActive && row.deletedAt === null,
      ).length;
      const readyDoctors = doctors.filter(
        (row) => view.doctor(row.id).bookingReady,
      ).length;
      const approved = catalogue.rows.filter(
        (row) => row.binding.isActive && row.approvalStatus === 'APPROVED',
      );
      const utility = approved.filter(
        (row) => row.fact?.category?.toUpperCase() === 'UTILITY',
      );
      const configured =
        connection !== null && connection.connectionStatus !== 'DISABLED';
      const ready =
        configured &&
        this.templates.providerAvailable &&
        connection.providerAppId === this.templates.appId &&
        connection.callbackAppId === this.templates.appId &&
        !connection.providerReviewRequired &&
        !connection.operationId &&
        !connection.signupSessionId &&
        whatsappConnectionReadiness(connection).length === 0;
      return ownerDashboardOverviewSchema.parse({
        setup: {
          clinicDetails:
            clinic.name.trim() !== '' &&
            !!clinic.phone?.trim() &&
            !!clinic.addressLine1?.trim(),
          clinicHours: clinic.openingHours.length > 0,
          services: activeServices > 0,
          doctors: readyDoctors > 0,
          whatsapp: ready,
          staff: activeStaff > 0,
        },
        counts: {
          activeDoctors: doctors.length,
          readyDoctors,
          activeServices,
          activeStaff,
        },
        whatsapp: {
          configured,
          ready,
          status: connection?.connectionStatus ?? null,
          displayPhoneNumber: connection?.displayPhoneNumber ?? null,
          approvedTemplateCount: approved.length,
          lastWebhookAt: connection?.lastWebhookAt ?? null,
          lastSuccessfulOutboundAt:
            connection?.lastSuccessfulOutboundAt ?? null,
        },
        messages: {
          reminderReady: utility.some(
            (row) => row.binding.purpose === 'APPOINTMENT_REMINDER',
          ),
          staffFollowUpReady: utility.some(
            (row) => row.binding.purpose === 'PATIENT_CONTACT',
          ),
        },
      });
    });
  }
}
