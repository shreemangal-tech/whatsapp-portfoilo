import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { DateTime } from 'luxon';
import { randomUUID } from 'node:crypto';
import { patientPortalAppointmentSchema } from '@clinic/contracts';
import {
  portalClinicAddress,
  maskPortalPatientName,
  maskPortalWhatsapp,
} from '@clinic/security';
import { nativeClinicProfileSchema } from '../clinic/clinic-settings.service.js';
import {
  nativeDoctorSchema,
  nativeServiceSchema,
  specializationDirectorySchema,
} from '../catalog/catalog-records.js';
import {
  nativeQueueEntrySchema,
  nativeQueueSessionSchema,
} from '../token-queue/queue-records.js';
import { portalError } from './portal-records.js';
import type { FirebasePortalSessionService } from './portal-sessions.service.js';

/** Public DTO builder; clinic/patient authority comes only from the current portal session. */
export class FirebasePortalReadService {
  constructor(
    readonly sessions: FirebasePortalSessionService,
    readonly cancellationEnabled = false,
    readonly reschedulingEnabled = false,
  ) {}
  async exchange(raw: unknown) {
    return conditionalTransaction(this.sessions.grants.db, async (tx) => {
      const plan = await this.sessions.prepareExchange(tx, raw);
      const appointment = await this.present(tx, plan.scope);
      this.fence(tx, plan.session.clinicId);
      plan.apply();
      return {
        appointment,
        sessionToken: plan.sessionToken,
        cookieExpiresAt: plan.cookieExpiresAt,
      };
    });
  }
  async read(rawToken: unknown) {
    return conditionalTransaction(this.sessions.grants.db, async (tx) => {
      const auth = await this.sessions.requireWithin(tx, rawToken);
      const result = await this.present(tx, auth.scope);
      this.fence(tx, auth.session.clinicId);
      auth.apply();
      return result;
    });
  }
  private fence(tx: ConditionalTransaction, clinicId: string) {
    tx.update(this.sessions.grants.db.doc('clinics/' + clinicId), {
      _portalReadFence: randomUUID(),
    });
  }
  private async present(
    tx: ConditionalTransaction,
    scope: Awaited<
      ReturnType<FirebasePortalSessionService['grants']['resolveWithin']>
    >,
  ) {
    const { appointment: row, patient } = scope,
      { db, now } = this.sessions.grants;
    const gate = db.doc('clinics/' + row.clinicId);
    const [clinicDoc, doctorDoc, directoryDoc, serviceDoc] = await tx.getAll(
      gate,
      db.doc(`${gate.path}/doctors/${row.doctorId}`),
      db.doc('referenceData/specializations'),
      ...(row.serviceId
        ? [db.doc(`${gate.path}/services/${row.serviceId}`)]
        : []),
    );
    const clinic = nativeClinicProfileSchema.parse(clinicDoc?.data()),
      doctor = nativeDoctorSchema.parse(doctorDoc?.data());
    const service = row.serviceId
      ? nativeServiceSchema.parse(serviceDoc?.data())
      : null;
    const directory = directoryDoc?.exists
      ? specializationDirectorySchema.parse(directoryDoc.data())
      : { items: [] };
    if (
      clinic.id !== row.clinicId ||
      doctor.clinicId !== row.clinicId ||
      doctor.id !== row.doctorId ||
      (service !== null &&
        (service.clinicId !== row.clinicId || service.id !== row.serviceId))
    )
      throw portalError('PORTAL_DATA_INCONSISTENT', 503);
    const start = DateTime.fromISO(row.startAt).setZone(row.timezone),
      end = DateTime.fromISO(row.endAt).setZone(row.timezone);
    const common = {
      bookingReference: row.bookingReference,
      status: row.status,
      localDate: start.toISODate(),
      doctor: {
        name: doctor.name,
        specialization:
          doctor.specializationCustom ??
          directory.items.find((item) => item.id === doctor.specializationId)
            ?.name ??
          doctor.specialization,
      },
      service: service
        ? { name: service.name, feeMinor: row.feeMinor, currency: row.currency }
        : null,
      clinic: {
        name: clinic.name,
        phone: clinic.phone,
        address: portalClinicAddress(clinic),
        latitude: clinic.latitude,
        longitude: clinic.longitude,
      },
      patient: {
        displayName: maskPortalPatientName(patient.name),
        maskedWhatsapp: maskPortalWhatsapp(patient.whatsappE164),
      },
    };
    // Capabilities follow registered actions and current appointment state.
    const capabilities = {
      canCancel:
        this.cancellationEnabled &&
        ['HELD', 'CONFIRMED'].includes(row.status) &&
        row.startAt > now().toISOString(),
      canReschedule:
        this.reschedulingEnabled &&
        row.status === 'CONFIRMED' &&
        row.startAt > now().toISOString(),
      requiresStepUp: false,
    };
    let appointment;
    if (row.bookingMode === 'TOKEN_QUEUE') {
      if (row.tokenQueueEntryId === null || row.tokenQueueSessionId === null)
        throw portalError('PORTAL_DATA_INCONSISTENT', 503);
      const entry = nativeQueueEntrySchema.parse(
        (
          await tx.get(
            db.doc(`${gate.path}/tokenQueueEntries/${row.tokenQueueEntryId}`),
          )
        ).data(),
      );
      const session = nativeQueueSessionSchema.parse(
        (
          await tx.get(
            db.doc(
              `${gate.path}/tokenQueueSessions/${row.tokenQueueSessionId}`,
            ),
          )
        ).data(),
      );
      if (
        entry.clinicId !== row.clinicId ||
        entry.id !== row.tokenQueueEntryId ||
        entry.appointmentId !== row.id ||
        entry.queueSessionId !== session.id ||
        session.id !== row.tokenQueueSessionId ||
        session.clinicId !== row.clinicId ||
        session.doctorId !== row.doctorId
      )
        throw portalError('PORTAL_DATA_INCONSISTENT', 503);
      capabilities.canCancel =
        capabilities.canCancel && entry.status === 'WAITING';
      capabilities.canReschedule =
        capabilities.canReschedule && entry.status === 'WAITING';
      const base = db
        .collection(`${gate.path}/tokenQueueEntries`)
        .where('clinicId', '==', row.clinicId)
        .where('queueSessionId', '==', session.id);
      const current = await tx.query(
        base.where('status', '==', 'CURRENT').orderBy('tokenNumber').limit(2),
        gate,
      );
      if (current.size > 1) throw portalError('PORTAL_DATA_INCONSISTENT', 503);
      const first = current.docs[0],
        currentEntry = first
          ? nativeQueueEntrySchema.parse(first.data())
          : null;
      if (
        currentEntry &&
        (currentEntry.id !== first?.id ||
          currentEntry.clinicId !== row.clinicId ||
          currentEntry.queueSessionId !== session.id)
      )
        throw portalError('PORTAL_DATA_INCONSISTENT', 503);
      const ahead = await tx.count(
        base
          .where('status', 'in', ['WAITING', 'CURRENT'])
          .where('tokenNumber', '<', entry.tokenNumber),
        gate,
      );
      const from = DateTime.fromISO(session.startsAt).setZone(session.timezone),
        to = DateTime.fromISO(session.endsAt).setZone(session.timezone);
      appointment = {
        ...common,
        localDate: from.toISODate(),
        bookingMode: 'TOKEN_QUEUE',
        timeSlot: null,
        tokenSession: {
          startLocalTime: from.toFormat('HH:mm'),
          endLocalTime: to.toFormat('HH:mm'),
        },
        token: {
          currentTokenNumber: currentEntry?.tokenNumber ?? null,
          patientsAhead: ahead,
          queueStatus: session.status,
          yourTokenNumber: entry.tokenNumber,
        },
      };
    } else
      appointment = {
        ...common,
        bookingMode: 'TIME_SLOT',
        timeSlot: {
          startLocalTime: start.toFormat('HH:mm'),
          endLocalTime: end.toFormat('HH:mm'),
        },
        token: null,
        tokenSession: null,
      };
    capabilities.requiresStepUp =
      capabilities.canCancel || capabilities.canReschedule;
    return patientPortalAppointmentSchema.parse({
      appointment,
      capabilities,
      lastUpdatedAt: now().toISOString(),
    });
  }
}
