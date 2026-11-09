import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { DateTime } from 'luxon';
import { z } from 'zod';
import {
  authorize,
  docPath,
  idSchema,
  key,
  transact,
  type Principal,
} from './shared.js';

const bookingSchema = z
  .object({
    id: idSchema,
    doctorId: idSchema,
    patientId: idSchema,
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
  })
  .strict()
  .refine(
    (v) =>
      v.start < v.end &&
      v.start % 60_000 === 0 &&
      v.end % 60_000 === 0 &&
      v.end - v.start <= 180 * 60_000,
    'POC_INVALID_INTERVAL',
  );
export type Booking = z.infer<typeof bookingSchema>;
const appointmentSchema = bookingSchema.and(
  z.object({
    status: z.enum(['CONFIRMED', 'CANCELLED']),
    generation: z.number().int(),
  }),
);
const doctorSchema = z.object({
  active: z.boolean(),
  timezone: z.string(),
  openStart: z.number(),
  openEnd: z.number(),
});
const sessionSchema = z.object({
  nextToken: z.number().int().positive(),
  capacity: z.number().int().positive(),
  closed: z.boolean(),
});

/** Minute occupancy is an isolated spike, not a replacement availability engine. */
export class BookingSpike {
  constructor(private readonly db: Firestore) {}

  async book(
    principal: Principal,
    clinicId: string,
    raw: Booking,
  ): Promise<string> {
    const input = bookingSchema.parse(raw);
    return transact(this.db, async (tx) => {
      await authorize(this.db, tx, principal, clinicId);
      const ref = this.db.doc(docPath(clinicId, 'appointments', input.id));
      const existing = await tx.get(ref);
      if (existing.exists) throw new Error('POC_ID_CONFLICT');
      await this.reserve(tx, clinicId, input);
      tx.create(ref, { ...input, status: 'CONFIRMED', generation: 1 });
      tx.create(
        this.db.doc(docPath(clinicId, 'events', key([input.id, 'created']))),
        { appointmentId: input.id, type: 'CREATED' },
      );
      tx.create(this.db.doc(docPath(clinicId, 'outbox', input.id)), {
        appointmentId: input.id,
        generation: 1,
        state: 'PENDING',
      });
      return input.id;
    });
  }

  async cancel(
    principal: Principal,
    clinicId: string,
    id: string,
  ): Promise<void> {
    await transact(this.db, async (tx) => {
      await authorize(this.db, tx, principal, clinicId);
      const ref = this.db.doc(docPath(clinicId, 'appointments', id));
      const appointment = appointmentSchema.parse((await tx.get(ref)).data());
      if (appointment.status === 'CANCELLED') return;
      const buckets = this.buckets(clinicId, appointment);
      const owned = await tx.getAll(...buckets);
      const gate = await this.gate(tx, clinicId, appointment);
      if (owned.some((s) => s.data()?.appointmentId !== id))
        throw new Error('POC_OCCUPANCY_CORRUPT');
      buckets.forEach((bucket) => {
        tx.delete(bucket);
      });
      tx.set(gate.ref, { revision: gate.revision + 1 });
      tx.update(ref, {
        status: 'CANCELLED',
        generation: appointment.generation + 1,
      });
      tx.set(this.db.doc(docPath(clinicId, 'events', key([id, 'cancelled']))), {
        appointmentId: id,
        type: 'CANCELLED',
      });
    });
  }

  async reschedule(
    principal: Principal,
    clinicId: string,
    id: string,
    start: number,
    end: number,
  ): Promise<void> {
    await transact(this.db, async (tx) => {
      await authorize(this.db, tx, principal, clinicId);
      const ref = this.db.doc(docPath(clinicId, 'appointments', id));
      const old = appointmentSchema.parse((await tx.get(ref)).data());
      if (old.status !== 'CONFIRMED') throw new Error('POC_INVALID_STATE');
      const input = bookingSchema.parse({
        id,
        doctorId: old.doctorId,
        patientId: old.patientId,
        start,
        end,
      });
      const oldBuckets = this.buckets(clinicId, old);
      const owned = await tx.getAll(...oldBuckets);
      const oldGate = await this.gate(tx, clinicId, old);
      if (owned.some((s) => s.data()?.appointmentId !== id))
        throw new Error('POC_OCCUPANCY_CORRUPT');
      // reserve reads every new bucket before writing anything; own buckets may be reused.
      const reservation = await this.checkReservation(tx, clinicId, input, id);
      oldBuckets.forEach((bucket) => {
        tx.delete(bucket);
      });
      reservation.buckets.forEach((bucket) => {
        tx.set(bucket, { appointmentId: id });
      });
      tx.set(oldGate.ref, { revision: oldGate.revision + 1 });
      tx.set(reservation.gate.ref, { revision: reservation.gate.revision + 1 });
      tx.update(ref, { start, end, generation: old.generation + 1 });
      tx.set(
        this.db.doc(
          docPath(clinicId, 'events', key([id, String(old.generation + 1)])),
        ),
        { appointmentId: id, type: 'RESCHEDULED' },
      );
    });
  }

  async allocateToken(
    principal: Principal,
    clinicId: string,
    sessionId: string,
    id: string,
    fail = false,
  ): Promise<number> {
    return transact(this.db, async (tx) => {
      await authorize(this.db, tx, principal, clinicId);
      const ref = this.db.doc(docPath(clinicId, 'tokenSessions', sessionId));
      const entryRef = this.db.doc(docPath(clinicId, 'tokenEntries', id));
      const [session, entry] = await tx.getAll(ref, entryRef);
      if (entry?.exists === true) {
        const data = z
          .object({ sessionId: idSchema, token: z.number().int() })
          .parse(entry.data());
        if (data.sessionId !== sessionId) throw new Error('POC_ID_CONFLICT');
        return data.token;
      }
      const data = sessionSchema.parse(session?.data());
      if (data.closed || data.nextToken > data.capacity)
        throw new Error('POC_QUEUE_UNAVAILABLE');
      tx.update(ref, { nextToken: data.nextToken + 1 });
      tx.create(entryRef, {
        sessionId,
        token: data.nextToken,
        status: 'WAITING',
      });
      tx.create(this.db.doc(docPath(clinicId, 'tokenAppointments', id)), {
        sessionId,
        token: data.nextToken,
      });
      tx.create(this.db.doc(docPath(clinicId, 'events', key([id, 'token']))), {
        type: 'TOKEN_ALLOCATED',
      });
      if (fail) throw new Error('INJECTED_ROLLBACK');
      return data.nextToken;
    });
  }

  async advance(
    principal: Principal,
    clinicId: string,
    sessionId: string,
    expectedVersion: number,
  ): Promise<number | null> {
    return transact(this.db, async (tx) => {
      await authorize(this.db, tx, principal, clinicId);
      const ref = this.db.doc(docPath(clinicId, 'tokenSessions', sessionId));
      const snapshot = await tx.get(ref);
      const session = sessionSchema.parse(snapshot.data());
      const version = z
        .number()
        .int()
        .parse(snapshot.data()?.version ?? 0);
      if (session.closed || expectedVersion !== version)
        throw new Error('POC_QUEUE_CHANGED');
      const currentId = z
        .string()
        .nullable()
        .parse(snapshot.data()?.currentId ?? null);
      const currentRef =
        currentId === null
          ? null
          : this.db.doc(docPath(clinicId, 'tokenEntries', currentId));
      const current = currentRef === null ? null : await tx.get(currentRef);
      const waiting = await tx.query(
        this.db
          .collection(`clinics/${idSchema.parse(clinicId)}/tokenEntries`)
          .where('sessionId', '==', sessionId)
          .where('status', '==', 'WAITING')
          .orderBy('token')
          .limit(1),
        ref,
      );
      if (current !== null && current.data()?.status !== 'CURRENT')
        throw new Error('POC_QUEUE_CHANGED');
      const next = waiting.docs[0];
      if (currentRef !== null) tx.update(currentRef, { status: 'COMPLETED' });
      if (next !== undefined) tx.update(next.ref, { status: 'CURRENT' });
      tx.update(ref, { version: version + 1, currentId: next?.id ?? null });
      return next === undefined
        ? null
        : z.number().int().parse(next.data().token);
    });
  }

  private buckets(clinicId: string, input: Booking) {
    return Array.from({ length: (input.end - input.start) / 60_000 }, (_, n) =>
      this.db.doc(
        docPath(
          clinicId,
          'occupancy',
          key([input.doctorId, String(input.start / 60_000 + n)]),
        ),
      ),
    );
  }
  private async gate(
    tx: ConditionalTransaction,
    clinicId: string,
    input: Booking,
  ) {
    const doctor = doctorSchema.parse(
      (
        await tx.get(this.db.doc(docPath(clinicId, 'doctors', input.doctorId)))
      ).data(),
    );
    const date = DateTime.fromMillis(input.start, { zone: doctor.timezone });
    if (
      !date.isValid ||
      date.toISODate() !==
        DateTime.fromMillis(input.end - 1, {
          zone: doctor.timezone,
        }).toISODate()
    )
      throw new Error('POC_CROSS_DAY_UNPROVEN');
    if (
      !doctor.active ||
      input.start < doctor.openStart ||
      input.end > doctor.openEnd
    )
      throw new Error('POC_UNAVAILABLE');
    const patient = await tx.get(
      this.db.doc(docPath(clinicId, 'patients', input.patientId)),
    );
    if (patient.data()?.active !== true)
      throw new Error('POC_RESOURCE_NOT_FOUND');
    const ref = this.db.doc(
      docPath(clinicId, 'doctorDays', key([input.doctorId, date.toISODate()])),
    );
    const snapshot = await tx.get(ref);
    return {
      ref,
      revision: z
        .number()
        .int()
        .parse(snapshot.data()?.revision ?? 0),
    };
  }
  private async checkReservation(
    tx: ConditionalTransaction,
    clinicId: string,
    input: Booking,
    ownId?: string,
  ) {
    const gate = await this.gate(tx, clinicId, input);
    const buckets = this.buckets(clinicId, input);
    const occupied = await tx.getAll(...buckets);
    if (occupied.some((s) => s.exists && s.data()?.appointmentId !== ownId))
      throw new Error('SLOT_UNAVAILABLE');
    return { gate, buckets };
  }
  private async reserve(
    tx: ConditionalTransaction,
    clinicId: string,
    input: Booking,
  ) {
    const reservation = await this.checkReservation(tx, clinicId, input);
    tx.set(reservation.gate.ref, { revision: reservation.gate.revision + 1 });
    reservation.buckets.forEach((bucket) => {
      tx.create(bucket, { appointmentId: input.id });
    });
  }
}
