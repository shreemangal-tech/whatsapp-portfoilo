import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import type { FirebaseIdentityProvider } from './firebase-identity-provider.js';
import {
  firebaseUidSchema,
  userRecordSchema,
  membershipRecordSchema,
} from './identity-record.js';
import { BackendError } from '../errors.js';

const jobSchema = z.object({
  uid: firebaseUidSchema,
  status: z.enum(['PENDING', 'RUNNING', 'READY', 'FAILED']),
  attempts: z.number().int().nonnegative(),
  leaseId: z.uuid().nullable(),
  leaseUntil: z.iso.datetime().nullable(),
  nextAttemptAt: z.iso.datetime(),
});
export function pendingStaffIdentity(uid: string) {
  return {
    uid,
    status: 'PENDING',
    attempts: 0,
    leaseId: null,
    leaseUntil: null,
    nextAttemptAt: new Date().toISOString(),
    failureCode: null,
  };
}
export class StaffIdentityService {
  constructor(
    private readonly db: Firestore,
    private readonly provider: FirebaseIdentityProvider,
    private readonly now = () => new Date(),
  ) {}
  async run(rawUid: string) {
    const uid = firebaseUidSchema.parse(rawUid);
    const ref = this.db.doc(`staffIdentityJobs/${uid}`);
    const leaseId = randomUUID();
    const claimed = await conditionalTransaction(this.db, async (tx) => {
      const snapshot = await tx.get(ref);
      const job = jobSchema.safeParse(snapshot.data());
      if (!job.success || job.data.uid !== uid) {
        if (snapshot.exists)
          tx.update(ref, {
            status: 'FAILED',
            failureCode: 'STAFF_IDENTITY_JOB_INVALID',
          });
        return false;
      }
      if (
        !['PENDING', 'RUNNING'].includes(job.data.status) ||
        Date.parse(job.data.nextAttemptAt) > this.now().getTime() ||
        (job.data.leaseUntil !== null &&
          Date.parse(job.data.leaseUntil) > this.now().getTime())
      )
        return false;
      const user = userRecordSchema.safeParse(
        (await tx.get(this.db.doc(`users/${uid}`))).data(),
      );
      const members =
        user.success && user.data.membershipClinics.length
          ? await tx.getAll(
              ...user.data.membershipClinics.map((id) =>
                this.db.doc(`clinics/${id}/members/${uid}`),
              ),
            )
          : [];
      const active = members.some((doc) => {
        const member = membershipRecordSchema.safeParse(doc.data());
        return (
          member.success &&
          user.success &&
          member.data.status === 'ACTIVE' &&
          member.data.userId === user.data.profile.id
        );
      });
      if (
        !user.success ||
        user.data.status !== 'ACTIVE' ||
        !active ||
        job.data.attempts >= 5
      ) {
        tx.update(ref, {
          status: 'FAILED',
          failureCode: 'STAFF_IDENTITY_UNAVAILABLE',
          leaseId: null,
          leaseUntil: null,
        });
        return false;
      }
      tx.update(ref, {
        status: 'RUNNING',
        attempts: job.data.attempts + 1,
        leaseId,
        leaseUntil: new Date(this.now().getTime() + 60_000).toISOString(),
        nextAttemptAt: new Date(this.now().getTime() + 60_000).toISOString(),
      });
      return true;
    });
    if (!claimed) return;
    let succeeded = false;
    try {
      await this.provider.ensure(uid);
      succeeded = true;
    } catch {
      /* Provider errors may contain credentials. */
    }
    await conditionalTransaction(this.db, async (tx) => {
      const current = jobSchema.safeParse((await tx.get(ref)).data());
      if (!current.success || current.data.leaseId !== leaseId) return;
      tx.update(ref, {
        status: succeeded
          ? 'READY'
          : current.data.attempts >= 5
            ? 'FAILED'
            : 'PENDING',
        leaseId: null,
        leaseUntil: null,
        failureCode: succeeded ? null : 'STAFF_IDENTITY_PROVIDER_FAILED',
        attemptedAt: this.now().toISOString(),
        nextAttemptAt: new Date(
          this.now().getTime() + 30 * 2 ** current.data.attempts * 1000,
        ).toISOString(),
      });
    });
  }
  async ensure(uid: string, membershipId: string) {
    await this.run(uid);
    for (let attempt = 0; attempt < 12; attempt++) {
      const snapshot = await this.db.doc(`staffIdentityJobs/${uid}`).get();
      if (!snapshot.exists || snapshot.data()?.status === 'READY') {
        try {
          await this.provider.ensure(uid);
          return;
        } catch {
          break;
        }
      }
      if (snapshot.data()?.status !== 'RUNNING') break;
      await delay(250);
    }
    throw new BackendError(
      503,
      'AUTH_PROVIDER_UNAVAILABLE',
      'Staff access was saved; identity provisioning is pending. Retry recovery shortly.',
      { membershipId, retryable: true },
    );
  }
  async drain() {
    const docs = await this.db
      .collection('staffIdentityJobs')
      .where('status', 'in', ['PENDING', 'RUNNING'])
      .where('nextAttemptAt', '<=', this.now().toISOString())
      .orderBy('nextAttemptAt')
      .limit(25)
      .get();
    for (const doc of docs.docs) await this.run(doc.id);
  }
}
