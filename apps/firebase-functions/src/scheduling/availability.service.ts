import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { DateTime } from 'luxon';
import {
  availabilityQuerySchema,
  availabilityResponseSchema,
  earliestAvailabilityQuerySchema,
  earliestAvailabilityResponseSchema,
  type AvailabilitySlot,
} from '@clinic/contracts';
import {
  generateBookingSlots,
  type EffectiveBookingCandidate,
} from '@clinic/scheduling';
import { z } from 'zod';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { loadNativeCatalog } from '../catalog/catalog-reader.js';
import { BackendError } from '../errors.js';

const datesQuerySchema = z.strictObject({
  serviceId: z.uuid(),
  doctorId: z.uuid().optional(),
  excludeAppointmentId: z.uuid().optional(),
  limit: z.number().int().min(1).max(366),
  offset: z.number().int().min(0).max(366),
});
const appointmentSchema = z
  .object({
    id: z.uuid(),
    clinicId: z.uuid(),
    doctorId: z.uuid(),
    startAt: z.iso.datetime(),
    endAt: z.iso.datetime(),
    status: z.enum(['HELD', 'CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW']),
  })
  .refine((row) => Date.parse(row.endAt) > Date.parse(row.startAt));
type ScopedAppointment = Omit<
  z.infer<typeof appointmentSchema>,
  'startAt' | 'endAt'
> & { startAt: Date; endAt: Date };
const missing = () =>
  new BackendError(
    404,
    'RESOURCE_NOT_FOUND',
    'The requested availability resource was not found.',
  );
const invalid = (details?: unknown) =>
  new BackendError(
    400,
    'INVALID_AVAILABILITY_QUERY',
    'Availability query is invalid.',
    { details },
  );
const mismatch = () =>
  new BackendError(
    403,
    'TENANT_MISMATCH',
    'The requested resource does not belong to this clinic.',
  );

export class FirebaseAvailabilityService {
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly now = () => new Date(),
  ) {}

  async get(
    actor: FirebaseActor,
    clinicId: string,
    raw: unknown,
    options: { excludeAppointmentId?: string } = {},
  ) {
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId);
      return this.within(tx, clinicId, raw, options);
    });
  }
  /** For an already authorized domain transaction; booking must still commit an overlap guard. */
  async within(
    tx: ConditionalTransaction,
    clinicId: string,
    raw: unknown,
    options: { excludeAppointmentId?: string } = {},
  ) {
    const query = this.parse(availabilityQuerySchema.strict().safeParse(raw));
    const now = this.now();
    const { view } = await loadNativeCatalog(this.db, tx, clinicId, now);
    const candidate = view.candidate(query.doctorId, query.serviceId);
    if (candidate === null) throw missing();
    await this.exclusion(tx, clinicId, options.excludeAppointmentId);
    const day = DateTime.fromISO(query.date, {
      zone: view.clinic.timezone,
    }).startOf('day');
    const appointments = day.isValid
      ? await this.appointments(
          tx,
          clinicId,
          [candidate.doctorId],
          day.toJSDate(),
          day.plus({ days: 1 }).startOf('day').toJSDate(),
        )
      : [];
    return availabilityResponseSchema.parse({
      date: query.date,
      doctorId: candidate.doctorId,
      serviceId: query.serviceId ?? null,
      timezone: view.clinic.timezone,
      slots: this.slots(
        candidate,
        query.date,
        now,
        appointments.filter((row) => row.id !== options.excludeAppointmentId),
      ),
    });
  }

  async earliest(actor: FirebaseActor, clinicId: string, raw: unknown) {
    const query = this.parse(
      earliestAvailabilityQuerySchema.strict().safeParse(raw),
    );
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId);
      const now = this.now(),
        { view } = await loadNativeCatalog(this.db, tx, clinicId, now);
      const service = view.services.get(query.serviceId);
      if (service?.deletedAt !== null) throw missing();
      const candidates = service.isActive
        ? this.candidates(view, query.serviceId, query.doctorId)
        : [];
      const result: AvailabilitySlot[] = [];
      if (candidates.length) {
        const today = DateTime.fromJSDate(now, {
          zone: view.clinic.timezone,
        }).startOf('day');
        const requested = DateTime.fromISO(query.dateFrom, {
          zone: view.clinic.timezone,
        }).startOf('day');
        const start = requested < today ? today : requested;
        const end = today.plus({
          days: Math.max(...candidates.map((row) => row.bookingHorizonDays)),
        });
        const appointments =
          start.isValid && start <= end
            ? await this.appointments(
                tx,
                clinicId,
                candidates.map((row) => row.doctorId),
                start.toJSDate(),
                end.plus({ days: 1 }).toJSDate(),
              )
            : [];
        for (
          let day = start;
          day.isValid && day <= end && result.length < 20;
          day = day.plus({ days: 1 })
        ) {
          for (const candidate of candidates)
            result.push(
              ...this.slots(
                candidate,
                day.toFormat('yyyy-MM-dd'),
                now,
                appointments.filter(
                  (row) => row.doctorId === candidate.doctorId,
                ),
              ),
            );
          result.sort(
            (a, b) =>
              a.startAt.localeCompare(b.startAt) ||
              a.doctorName.localeCompare(b.doctorName),
          );
          if (result.length > 20) result.length = 20;
        }
      }
      return earliestAvailabilityResponseSchema.parse({
        dateFrom: query.dateFrom,
        serviceId: query.serviceId,
        timezone: view.clinic.timezone,
        slots: result,
      });
    });
  }

  async availableDates(actor: FirebaseActor, clinicId: string, raw: unknown) {
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId);
      return this.availableDatesWithin(tx, clinicId, raw);
    });
  }
  /** Internal date discovery for a transaction whose tenant/grant is already authorized. */
  async availableDatesWithin(
    tx: ConditionalTransaction,
    clinicId: string,
    raw: unknown,
  ) {
    const query = this.parse(datesQuerySchema.safeParse(raw)),
      now = this.now();
    const { view } = await loadNativeCatalog(this.db, tx, clinicId, now);
    const service = view.services.get(query.serviceId);
    if (service?.deletedAt !== null) throw missing();
    await this.exclusion(tx, clinicId, query.excludeAppointmentId);
    const candidates = service.isActive
      ? this.candidates(view, service.id, query.doctorId)
      : [];
    const available: string[] = [];
    if (candidates.length) {
      const today = DateTime.fromJSDate(now, {
        zone: view.clinic.timezone,
      }).startOf('day');
      const horizon = Math.max(
        ...candidates.map((row) => row.bookingHorizonDays),
      );
      const appointments = await this.appointments(
        tx,
        clinicId,
        candidates.map((row) => row.doctorId),
        today.toJSDate(),
        today.plus({ days: horizon + 1 }).toJSDate(),
      );
      const grouped = new Map<string, ScopedAppointment[]>();
      for (const row of appointments)
        if (row.id !== query.excludeAppointmentId) {
          const group = grouped.get(row.doctorId) ?? [];
          group.push(row);
          grouped.set(row.doctorId, group);
        }
      for (
        let offset = 0;
        offset <= horizon && available.length < query.offset + query.limit + 1;
        offset++
      ) {
        const date = today.plus({ days: offset }).toFormat('yyyy-MM-dd');
        if (
          candidates.some(
            (candidate) =>
              offset <= candidate.bookingHorizonDays &&
              generateBookingSlots(
                candidate,
                date,
                now,
                grouped.get(candidate.doctorId) ?? [],
              ).length > 0,
          )
        )
          available.push(date);
      }
    }
    const dates = available.slice(query.offset, query.offset + query.limit);
    return {
      dates,
      hasMore: available.length > query.offset + dates.length,
      timezone: view.clinic.timezone,
    };
  }

  private candidates(
    view: Awaited<ReturnType<typeof loadNativeCatalog>>['view'],
    serviceId: string,
    doctorId?: string,
  ) {
    const result: EffectiveBookingCandidate[] = [];
    for (const doctor of view.doctors.values())
      if (doctorId === undefined || doctor.id === doctorId) {
        const candidate = view.candidate(doctor.id, serviceId);
        if (candidate?.isBookable) result.push(candidate);
      }
    return result.sort(
      (a, b) =>
        a.doctorName.localeCompare(b.doctorName) ||
        a.doctorId.localeCompare(b.doctorId),
    );
  }
  private slots(
    candidate: EffectiveBookingCandidate,
    date: string,
    now: Date,
    appointments: ScopedAppointment[],
  ): AvailabilitySlot[] {
    return generateBookingSlots(candidate, date, now, appointments).map(
      (slot) => ({
        doctorId: candidate.doctorId,
        doctorName: candidate.doctorName,
        durationMinutes: candidate.terms.durationMinutes,
        timezone: candidate.timezone,
        localDate: slot.localDate,
        startLocalTime: slot.startLocalTime,
        endLocalTime: slot.endLocalTime,
        startAt: slot.startAt.toISOString(),
        endAt: slot.endAt.toISOString(),
      }),
    );
  }
  private async appointments(
    tx: ConditionalTransaction,
    clinicId: string,
    doctorIds: string[],
    start: Date,
    end: Date,
  ): Promise<ScopedAppointment[]> {
    const gate = this.db.doc(`clinics/${clinicId}`);
    let query = this.db
      .collection(`${gate.path}/appointments`)
      .where('status', 'in', ['HELD', 'CONFIRMED'])
      .where('startAt', '<', end.toISOString())
      .where('endAt', '>', start.toISOString());
    if (doctorIds.length === 1)
      query = query.where('doctorId', '==', doctorIds[0]);
    const docs = await tx.gatedSnapshot(
      query.orderBy('startAt').orderBy('endAt'),
      gate,
    );
    const wanted = new Set(doctorIds);
    return docs.docs
      .map((doc) => {
        const row = appointmentSchema.parse(doc.data());
        if (row.id !== doc.id || row.clinicId !== clinicId) throw mismatch();
        return {
          ...row,
          startAt: new Date(row.startAt),
          endAt: new Date(row.endAt),
        };
      })
      .filter((row) => wanted.has(row.doctorId));
  }
  private async exclusion(
    tx: ConditionalTransaction,
    clinicId: string,
    id: string | undefined,
  ) {
    if (id === undefined) return;
    if (!z.uuid().safeParse(id).success) throw invalid();
    const doc = await tx.get(
      this.db.doc(`clinics/${clinicId}/appointments/${id}`),
    );
    if (!doc.exists) throw missing();
    const row = appointmentSchema.parse(doc.data());
    if (row.clinicId !== clinicId || row.id !== id) throw mismatch();
  }
  private async scope(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
  ) {
    if (!clinicId)
      throw new BackendError(
        400,
        'CLINIC_CONTEXT_REQUIRED',
        'A valid clinic context is required.',
      );
    return this.access.clinic(tx, actor, clinicId, ['SCHEDULE_READ']);
  }
  private parse<T>(result: z.ZodSafeParseResult<T>): T {
    if (result.success) return result.data;
    throw invalid(
      result.error.issues.map(({ path, code, message }) => ({
        path: path.map(String),
        code,
        message,
      })),
    );
  }
}
