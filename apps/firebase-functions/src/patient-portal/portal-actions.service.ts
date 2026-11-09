import { createHash, randomUUID } from 'node:crypto';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  portalActionIntentSchema,
  portalCancelPrepareSchema,
  portalCommitSchema,
  portalIdempotencyKeySchema,
  portalMutationResultSchema,
  portalActionSchema,
  portalRescheduleTargetSchema,
  portalReschedulePrepareSchema,
  portalRescheduleOptionsQuerySchema,
  portalRescheduleOptionsSchema,
  type PortalRescheduleTarget,
} from '@clinic/contracts';
import {
  PORTAL_INTENT_MINUTES,
  PORTAL_GRANT_RETENTION_DAYS,
} from '@clinic/security';
import { z } from 'zod';
import { DateTime } from 'luxon';
import { AppointmentReader } from '../appointments/appointment-reader.js';
import type { FirebaseAppointmentsService } from '../appointments/appointments.service.js';
import type { NativePatientAppointmentActor } from '../appointments/appointment-actor.js';
import type { FirebaseTokenQueueService } from '../token-queue/token-queue.service.js';
import { QueueSessions } from '../token-queue/queue-sessions.js';
import type { NativeAppointment } from '../appointments/appointment-records.js';
import { portalError } from './portal-records.js';
import type {
  FirebasePortalVerificationService,
  PortalMutationSecurityInput,
} from './portal-verification.service.js';

const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const scope = {
  clinicId: z.uuid(),
  appointmentId: z.uuid(),
  patientId: z.uuid(),
  sessionId: z.uuid(),
  grantId: z.uuid(),
};
const intentSchema = z.object({
  ...scope,
  id: z.uuid(),
  action: portalActionSchema,
  target: portalRescheduleTargetSchema.nullable().default(null),
  targetSnapshot: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable()
    .default(null),
  snapshot: z.string().regex(/^[a-f0-9]{64}$/),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  usedAt: z.iso.datetime().nullable(),
});
const replaySchema = z.object({
  ...scope,
  key: z.uuid(),
  intentId: z.uuid(),
  result: portalMutationResultSchema,
});
type Authorization = Awaited<
  ReturnType<FirebasePortalVerificationService['security']['authorizeWithin']>
>;
const unavailable = () => portalError('PORTAL_ACTION_UNAVAILABLE', 409);

/** Public patient actions reuse the atomic domain/reminder/queue kernels. */
export class FirebasePortalActionService {
  constructor(
    readonly verification: FirebasePortalVerificationService,
    readonly appointments: FirebaseAppointmentsService,
    readonly action: 'CANCEL' | 'RESCHEDULE' = 'CANCEL',
    readonly queues?: FirebaseTokenQueueService,
  ) {}
  get grants() {
    return this.verification.security.sessions.grants;
  }
  private async authorize(
    tx: ConditionalTransaction,
    input: PortalMutationSecurityInput,
  ) {
    const auth = await this.verification.security.authorizeWithin(tx, {
      ...input,
      requireStepUp: true,
    });
    await this.verification.requireStepUpWithin(tx, auth);
    return auth;
  }
  private fields(auth: Authorization) {
    const s = auth.session;
    return {
      clinicId: s.clinicId,
      appointmentId: s.appointmentId,
      patientId: s.patientId,
      sessionId: s.id,
      grantId: s.grantId,
    };
  }
  private matches(
    auth: Authorization,
    record: z.infer<typeof replaySchema> | z.infer<typeof intentSchema>,
  ) {
    return Object.entries(this.fields(auth)).every(
      ([key, value]) => record[key as keyof typeof scope] === value,
    );
  }
  private intent(cid: string, id: string) {
    return this.grants.db.doc(`clinics/${cid}/portalActionIntents/${id}`);
  }
  private actor(auth: Authorization): NativePatientAppointmentActor {
    return {
      actorType: 'PATIENT',
      clinicId: auth.session.clinicId,
      patientId: auth.session.patientId,
      sourcePortalSessionId: auth.session.id,
    };
  }
  private targetSnapshot(row: NativeAppointment) {
    return digest({
      bookingMode: row.bookingMode,
      doctorId: row.doctorId,
      serviceId: row.serviceId,
      startAt: row.startAt,
      endAt: row.endAt,
      timezone: row.timezone,
      feeMinor: row.feeMinor,
      currency: row.currency,
      tokenQueueSessionId: row.tokenQueueSessionId,
    });
  }
  private async plan(
    tx: ConditionalTransaction,
    auth: Authorization,
    target: PortalRescheduleTarget | null,
  ) {
    const s = auth.session,
      actor = this.actor(auth),
      row = auth.scope.appointment;
    if (this.action === 'CANCEL') {
      if (target !== null) throw unavailable();
      return this.appointments.prepareMutation(
        tx,
        actor,
        s.clinicId,
        s.appointmentId,
        'CANCELLED',
        null,
      );
    }
    if (target?.bookingMode !== row.bookingMode) throw unavailable();
    if (target.bookingMode === 'TIME_SLOT') {
      if (Date.parse(target.startAt) === Date.parse(row.startAt))
        throw unavailable();
      return this.appointments.prepareReschedule(
        tx,
        actor,
        s.clinicId,
        s.appointmentId,
        target.startAt,
      );
    }
    if (!this.queues) throw unavailable();
    await this.grants.entitlements.assertFeatures(tx, s.clinicId, [
      'token_queue',
    ]);
    return this.queues.preparePatientMove(
      tx,
      actor,
      s.clinicId,
      s.appointmentId,
      target.queueSessionId,
    );
  }
  async options(sessionToken: unknown, raw: unknown) {
    const parsed = portalRescheduleOptionsQuerySchema.safeParse(raw);
    if (!parsed.success) throw portalError('PORTAL_INPUT_INVALID', 400);
    if (this.action !== 'RESCHEDULE') throw unavailable();
    return conditionalTransaction(this.grants.db, async (tx) => {
      const auth = await this.verification.security.sessions.requireWithin(
        tx,
        sessionToken,
      );
      await this.current(tx, auth);
      const row = auth.scope.appointment;
      const capacity = await this.appointments.capacityWithin(
        tx,
        row.clinicId,
        {
          doctorId: row.doctorId,
          ...(row.serviceId ? { serviceId: row.serviceId } : {}),
          date: parsed.data.localDate,
        },
        { excludeAppointmentId: row.id },
      );
      const time = (iso: string) =>
        DateTime.fromISO(iso).setZone(capacity.timezone).toFormat('HH:mm');
      let result;
      let sessionPlan:
        Awaited<ReturnType<QueueSessions['prepare']>> | undefined;
      if (row.bookingMode === 'TIME_SLOT')
        result = portalRescheduleOptionsSchema.parse({
          bookingMode: 'TIME_SLOT',
          localDate: parsed.data.localDate,
          timezone: capacity.timezone,
          options: capacity.slots
            .filter((slot) => slot.startAt !== row.startAt)
            .map((slot) => ({
              startAt: slot.startAt,
              startLocalTime: time(slot.startAt),
              endLocalTime: time(slot.endAt),
            })),
        });
      else {
        await this.grants.entitlements.assertFeatures(tx, row.clinicId, [
          'token_queue',
        ]);
        const sessions = await new QueueSessions(
          this.grants.db,
          this.grants.now,
        ).prepare(tx, row.clinicId, row.doctorId, parsed.data.localDate);
        result = portalRescheduleOptionsSchema.parse({
          bookingMode: 'TOKEN_QUEUE',
          localDate: parsed.data.localDate,
          timezone: capacity.timezone,
          options: sessions.rows
            .filter(
              (session) =>
                session.id !== row.tokenQueueSessionId &&
                session.status === 'OPEN' &&
                session.endsAt > this.grants.now().toISOString() &&
                capacity.slots.some(
                  (slot) =>
                    slot.startAt >= session.startsAt &&
                    slot.endAt <= session.endsAt,
                ),
            )
            .map((session) => ({
              queueSessionId: session.id,
              startLocalTime: time(session.startsAt),
              endLocalTime: time(session.endsAt),
            })),
        });
        sessionPlan = sessions;
      }
      auth.apply();
      sessionPlan?.apply();
      tx.update(this.grants.db.doc('clinics/' + row.clinicId), {
        _portalActionFence: randomUUID(),
      });
      return result;
    });
  }
  private async current(tx: ConditionalTransaction, auth: Authorization) {
    const row = auth.scope.appointment;
    if (
      !['HELD', 'CONFIRMED'].includes(row.status) ||
      (this.action === 'RESCHEDULE' && row.status !== 'CONFIRMED') ||
      row.startAt <= this.grants.now().toISOString()
    )
      throw unavailable();
    const appointment = await new AppointmentReader(
      this.grants.db,
      tx,
      row.clinicId,
    ).serialize(row);
    if (
      row.bookingMode === 'TOKEN_QUEUE' &&
      appointment.tokenQueue?.status !== 'WAITING'
    )
      throw unavailable();
    return digest({ row, queue: appointment.tokenQueue });
  }
  async prepare(raw: unknown, input: PortalMutationSecurityInput) {
    const parsed =
      this.action === 'CANCEL'
        ? portalCancelPrepareSchema.safeParse(raw)
        : portalReschedulePrepareSchema.safeParse(raw);
    if (!parsed.success) throw portalError('PORTAL_INPUT_INVALID', 400);
    const target = 'target' in parsed.data ? parsed.data.target : null;
    const id = randomUUID();
    return conditionalTransaction(this.grants.db, async (tx) => {
      const auth = await this.authorize(tx, input);
      const snapshot = await this.current(tx, auth);
      const targetPlan =
        this.action === 'RESCHEDULE' ? await this.plan(tx, auth, target) : null;
      const now = this.grants.now();
      const expiresAt = new Date(
        Math.min(
          now.getTime() + PORTAL_INTENT_MINUTES * 60000,
          Date.parse(auth.session.absoluteExpiresAt),
          Date.parse(auth.scope.grant.expiresAt),
          Date.parse(auth.scope.expiresAt),
        ),
      ).toISOString();
      const row = intentSchema.parse({
        ...this.fields(auth),
        id,
        action: this.action,
        target,
        targetSnapshot: targetPlan ? this.targetSnapshot(targetPlan.row) : null,
        snapshot,
        createdAt: now.toISOString(),
        expiresAt,
        usedAt: null,
      });
      auth.apply();
      // serialize() queries events under the clinic gate; fence the same gate at commit.
      tx.update(this.grants.db.doc('clinics/' + auth.session.clinicId), {
        _portalActionFence: randomUUID(),
      });
      tx.create(this.intent(auth.session.clinicId, id), row);
      return portalActionIntentSchema.parse({
        intentId: id,
        action: this.action,
        expiresAt,
      });
    });
  }
  async commit(
    raw: unknown,
    input: PortalMutationSecurityInput & { idempotencyKey: unknown },
  ) {
    const parsed = portalCommitSchema.safeParse(raw),
      key = portalIdempotencyKeySchema.safeParse(input.idempotencyKey);
    if (!parsed.success || !key.success)
      throw portalError('PORTAL_INPUT_INVALID', 400);
    return conditionalTransaction(this.grants.db, async (tx) => {
      const auth = await this.authorize(tx, input),
        cid = auth.session.clinicId;
      const ref = this.intent(cid, parsed.data.intentId),
        doc = await tx.get(ref);
      const intent = intentSchema.safeParse(doc.data());
      if (
        !intent.success ||
        intent.data.id !== parsed.data.intentId ||
        intent.data.action !== this.action ||
        !this.matches(auth, intent.data)
      )
        throw unavailable();
      const replayRef = this.grants.db.doc(
        `clinics/${cid}/portalActionReplays/${digest([auth.session.id, key.data])}`,
      );
      const replayDoc = await tx.get(replayRef);
      if (replayDoc.exists) {
        const replay = replaySchema.parse(replayDoc.data());
        if (
          !this.matches(auth, replay) ||
          replay.key !== key.data ||
          replay.intentId !== intent.data.id ||
          replay.result.action !== this.action
        )
          throw portalError('PORTAL_IDEMPOTENCY_CONFLICT', 409);
        auth.apply();
        return replay.result;
      }
      const now = this.grants.now().toISOString();
      if (
        intent.data.usedAt !== null ||
        intent.data.createdAt > now ||
        intent.data.expiresAt <= now ||
        intent.data.snapshot !== (await this.current(tx, auth))
      )
        throw unavailable();
      const plan = await this.plan(tx, auth, intent.data.target);
      if (
        this.action === 'RESCHEDULE' &&
        intent.data.targetSnapshot !== this.targetSnapshot(plan.row)
      )
        throw unavailable();
      const result = portalMutationResultSchema.parse(
        this.action === 'CANCEL'
          ? { action: 'CANCEL', status: 'CANCELLED' }
          : { action: 'RESCHEDULE', status: 'CONFIRMED' },
      );
      auth.apply();
      plan.apply();
      tx.update(ref, { usedAt: now });
      tx.update(this.grants.grant(cid, auth.session.grantId), {
        expiresAt: new Date(
          this.action === 'CANCEL'
            ? Math.min(
                Date.parse(auth.scope.grant.expiresAt),
                Date.parse(now) + PORTAL_GRANT_RETENTION_DAYS * 86400000,
              )
            : Date.parse(
                plan.appointment.tokenQueue?.session.endsAt ?? plan.row.endAt,
              ) +
                PORTAL_GRANT_RETENTION_DAYS * 86400000,
        ).toISOString(),
      });
      tx.create(replayRef, {
        ...this.fields(auth),
        key: key.data,
        intentId: intent.data.id,
        result,
      });
      return result;
    });
  }
}
