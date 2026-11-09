import type { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { docPath, idSchema, transact } from './shared.js';

const taskSchema = z
  .object({
    clinicId: idSchema,
    reminderId: idSchema,
    generation: z.number().int().positive(),
  })
  .strict();
const reminderSchema = z.object({
  appointmentId: idSchema,
  generation: z.number().int(),
  dueAt: z.number().int(),
  state: z.enum([
    'PENDING',
    'CLAIMED',
    'SENDING',
    'SENT',
    'CANCELLED',
    'UNCERTAIN',
    'FAILED',
  ]),
  attempts: z.number().int().nonnegative(),
  leaseUntil: z.number().int().optional(),
});
const appointmentSchema = z.object({
  status: z.string(),
  generation: z.number().int(),
  start: z.number().int(),
});
export class KnownRetryableRejection extends Error {}
export interface TaskIdentityVerifier {
  verify(bearer: string | undefined): Promise<boolean>;
}
export interface FakeMessageProvider {
  send(id: string): Promise<string>;
}
export const taskHorizonMs = 30 * 24 * 60 * 60 * 1000;
export function withinTaskHorizon(dueAt: number, now: number): boolean {
  return dueAt <= now + taskHorizonMs;
}

/** Local task harness; Google IAM/OIDC must be proven on real Cloud Tasks. */
export class ReminderSpike {
  constructor(
    private readonly db: Firestore,
    private readonly verifier: TaskIdentityVerifier,
    private readonly provider: FakeMessageProvider,
    private readonly now: () => number,
  ) {}

  async execute(
    raw: unknown,
    bearer?: string,
    afterClaim?: () => Promise<void>,
  ): Promise<void> {
    if (!(await this.verifier.verify(bearer)))
      throw new Error('TASK_UNAUTHENTICATED');
    const task = taskSchema.parse(raw);
    const ref = this.db.doc(
      docPath(task.clinicId, 'reminders', task.reminderId),
    );
    const claim = crypto.randomUUID();
    const claimed = await transact(this.db, async (tx) => {
      const r = reminderSchema.parse((await tx.get(ref)).data());
      if (r.generation !== task.generation) throw new Error('TASK_STALE');
      if (r.dueAt > this.now()) throw new Error('TASK_NOT_DUE');
      if (r.state === 'SENDING') {
        if ((r.leaseUntil ?? 0) <= this.now())
          tx.update(ref, { state: 'UNCERTAIN' });
        return false;
      }
      if (r.state === 'CLAIMED' && (r.leaseUntil ?? 0) > this.now())
        return false;
      if (!['PENDING', 'CLAIMED'].includes(r.state)) return false;
      const appointment = appointmentSchema.parse(
        (
          await tx.get(
            this.db.doc(
              docPath(task.clinicId, 'appointments', r.appointmentId),
            ),
          )
        ).data(),
      );
      if (
        appointment.status !== 'CONFIRMED' ||
        appointment.generation !== r.generation ||
        appointment.start <= this.now()
      ) {
        tx.update(ref, { state: 'CANCELLED' });
        return false;
      }
      tx.update(ref, {
        state: 'CLAIMED',
        claim,
        leaseUntil: this.now() + 60_000,
      });
      return true;
    });
    if (!claimed) return;
    await afterClaim?.();
    const sending = await transact(this.db, async (tx) => {
      const snapshot = await tx.get(ref);
      const r = reminderSchema.parse(snapshot.data());
      const appointment = appointmentSchema.parse(
        (
          await tx.get(
            this.db.doc(
              docPath(task.clinicId, 'appointments', r.appointmentId),
            ),
          )
        ).data(),
      );
      if (snapshot.data()?.claim !== claim || r.state !== 'CLAIMED')
        return false;
      if (
        appointment.status !== 'CONFIRMED' ||
        appointment.generation !== r.generation ||
        appointment.start <= this.now()
      ) {
        tx.update(ref, { state: 'CANCELLED' });
        return false;
      }
      tx.update(ref, { state: 'SENDING', attempts: r.attempts + 1 });
      return true;
    });
    if (!sending) return;
    let providerId: string;
    try {
      providerId = await this.provider.send(task.reminderId);
    } catch (error: unknown) {
      await transact(this.db, async (tx) => {
        const snapshot = await tx.get(ref);
        const r = reminderSchema.parse(snapshot.data());
        if (snapshot.data()?.claim !== claim) return;
        tx.update(ref, {
          state:
            error instanceof KnownRetryableRejection
              ? r.attempts < 3
                ? 'PENDING'
                : 'FAILED'
              : 'UNCERTAIN',
        });
      });
      if (error instanceof KnownRetryableRejection) throw error;
      return;
    }
    // A DB failure after remote success leaves SENDING; recovery marks UNCERTAIN.
    await transact(this.db, async (tx) => {
      const snapshot = await tx.get(ref);
      if (snapshot.data()?.claim !== claim) return;
      tx.update(ref, { state: 'SENT', providerId });
    });
  }
}
