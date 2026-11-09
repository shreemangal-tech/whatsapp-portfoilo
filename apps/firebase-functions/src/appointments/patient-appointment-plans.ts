import { randomUUID } from 'node:crypto';
import type { ConditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import { currencySchema } from '@clinic/contracts';
import { BackendError } from '../errors.js';
import type { FirebaseBotReplyService } from '../whatsapp/bot-reply.service.js';
import type { FirebaseAppointmentsService } from './appointments.service.js';
import type { FirebaseTokenQueueService } from '../token-queue/token-queue.service.js';
import type { FirebaseEntitlementService } from '../billing/entitlement.service.js';
import type { NativePatientAppointmentActor } from './appointment-actor.js';

export const expectedPatientBookingTermsSchema = z.strictObject({
  currency: currencySchema,
  durationMinutes: z.number().int().positive().max(1440),
  feeMinor: z.number().int().nonnegative(),
});
const book = z.strictObject({
  doctorId: z.uuid(),
  serviceId: z.uuid(),
  startAt: z.iso.datetime(),
  expectedTerms: expectedPatientBookingTermsSchema,
});
const queueBook = z.strictObject({
  queueSessionId: z.uuid(),
  serviceId: z.uuid(),
  expectedTerms: expectedPatientBookingTermsSchema,
});
const move = z.strictObject({
  appointmentId: z.uuid(),
  startAt: z.iso.datetime(),
});
const queueMove = z.strictObject({
  appointmentId: z.uuid(),
  queueSessionId: z.uuid(),
});
const cancel = z.strictObject({
  appointmentId: z.uuid(),
  reason: z.string().trim().min(1).max(500).nullable().optional(),
});

/** Domain plans for the real workflow; source completion/state/reply remain in the caller's transaction. */
export class FirebasePatientAppointmentPlans {
  constructor(
    readonly inputs: FirebaseBotReplyService,
    readonly appointments: FirebaseAppointmentsService,
    readonly queues: FirebaseTokenQueueService,
    readonly entitlements: FirebaseEntitlementService,
  ) {}

  private parse<T>(result: z.ZodSafeParseResult<T>): T {
    if (!result.success)
      throw new BackendError(
        400,
        'INVALID_APPOINTMENT_INPUT',
        'Patient appointment data is invalid.',
      );
    return result.data;
  }
  private async scope(
    tx: ConditionalTransaction,
    cid: string,
    sourceId: unknown,
    queue: boolean,
  ) {
    const input = await this.inputs.inputWithin(tx, cid, sourceId);
    await this.entitlements.assertFeatures(
      tx,
      cid,
      queue ? ['appointments', 'token_queue'] : ['appointments'],
    );
    const actor: NativePatientAppointmentActor = {
      actorType: 'PATIENT',
      clinicId: cid,
      patientId: input.patient.id,
      sourceAutomationJobId: input.job.id,
    };
    return { input, actor };
  }

  async prepareBook(
    tx: ConditionalTransaction,
    clinicId: string,
    sourceId: unknown,
    raw: unknown,
  ) {
    const input = this.parse(book.safeParse(raw));
    const { actor } = await this.scope(tx, clinicId, sourceId, false);
    return this.appointments.prepareCreation(
      tx,
      actor,
      clinicId,
      {
        patientId: actor.patientId,
        doctorId: input.doctorId,
        serviceId: input.serviceId,
        startAt: input.startAt,
      },
      randomUUID(),
      undefined,
      input.expectedTerms,
    );
  }
  async prepareQueueBook(
    tx: ConditionalTransaction,
    clinicId: string,
    sourceId: unknown,
    raw: unknown,
  ) {
    const input = this.parse(queueBook.safeParse(raw));
    const { actor } = await this.scope(tx, clinicId, sourceId, true);
    return this.queues.prepareBook(
      tx,
      actor,
      clinicId,
      {
        patientId: actor.patientId,
        queueSessionId: input.queueSessionId,
        serviceId: input.serviceId,
      },
      undefined,
      input.expectedTerms,
    );
  }
  async prepareMove(
    tx: ConditionalTransaction,
    clinicId: string,
    sourceId: unknown,
    raw: unknown,
  ) {
    const input = this.parse(move.safeParse(raw));
    const { actor } = await this.scope(tx, clinicId, sourceId, false);
    return this.appointments.prepareReschedule(
      tx,
      actor,
      clinicId,
      input.appointmentId,
      input.startAt,
    );
  }
  async prepareCancel(
    tx: ConditionalTransaction,
    clinicId: string,
    sourceId: unknown,
    raw: unknown,
  ) {
    const input = this.parse(cancel.safeParse(raw));
    const { actor } = await this.scope(tx, clinicId, sourceId, false);
    return this.appointments.prepareMutation(
      tx,
      actor,
      clinicId,
      input.appointmentId,
      'CANCELLED',
      input.reason ?? null,
    );
  }
  async prepareQueueMove(
    tx: ConditionalTransaction,
    clinicId: string,
    sourceId: unknown,
    raw: unknown,
  ) {
    const input = this.parse(queueMove.safeParse(raw));
    const { actor } = await this.scope(tx, clinicId, sourceId, true);
    return this.queues.preparePatientMove(
      tx,
      actor,
      clinicId,
      input.appointmentId,
      input.queueSessionId,
    );
  }
}
