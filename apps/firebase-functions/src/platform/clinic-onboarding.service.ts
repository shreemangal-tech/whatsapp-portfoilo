import { FirebaseUidIdentityProvider } from '../identity/firebase-identity-provider.js';
import { randomUUID } from 'node:crypto';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { BackendError } from '../errors.js';
import {
  userRecordSchema,
  membershipRecordSchema,
} from '../identity/identity-record.js';
import type { OwnerCredentialsService } from '../identity/owner-credentials.service.js';
import { clinicRecordSchema, onboardingRecordSchema } from './clinic-record.js';
import { z } from 'zod';

export class ClinicOnboardingService {
  constructor(
    private readonly db: Firestore,
    private readonly auth: Auth,
    private readonly credentials: OwnerCredentialsService,
    private readonly now = () => new Date(),
  ) {}

  async run(clinicId: string): Promise<void> {
    const ref = this.db.doc(`clinicOnboarding/${z.uuid().parse(clinicId)}`);
    const leaseId = randomUUID();
    const claimed = await conditionalTransaction(this.db, async (tx) => {
      const snapshot = await tx.get(ref);
      const job = onboardingRecordSchema.safeParse(snapshot.data());
      if (!job.success || job.data.clinicId !== clinicId) {
        if (snapshot.exists)
          tx.update(ref, {
            status: 'FAILED',
            failureCode: 'ONBOARDING_JOB_INVALID',
            leaseId: null,
            leaseUntil: null,
          });
        return null;
      }
      if (
        !['PENDING', 'RUNNING'].includes(job.data.status) ||
        Date.parse(job.data.nextAttemptAt) > this.now().getTime() ||
        (job.data.leaseUntil !== null &&
          Date.parse(job.data.leaseUntil) > this.now().getTime())
      )
        return null;
      const [clinicDoc, userDoc, memberDoc] = await tx.getAll(
        this.db.doc(`clinics/${clinicId}`),
        this.db.doc(`users/${job.data.uid}`),
        this.db.doc(`clinics/${clinicId}/members/${job.data.uid}`),
      );
      const clinic = clinicRecordSchema.safeParse(clinicDoc?.data());
      const user = userRecordSchema.safeParse(userDoc?.data());
      const member = membershipRecordSchema.safeParse(memberDoc?.data());
      if (
        !clinic.success ||
        !user.success ||
        !member.success ||
        clinic.data.deletedAt !== null ||
        member.data.status !== 'ACTIVE' ||
        member.data.role !== 'OWNER' ||
        member.data.userId !== user.data.profile.id ||
        user.data.profile.email !== job.data.email ||
        user.data.status !== 'PENDING_VERIFICATION'
      ) {
        tx.update(ref, {
          status: 'FAILED',
          failureCode: 'OWNER_INVITATION_NOT_AVAILABLE',
          leaseId: null,
          leaseUntil: null,
        });
        return null;
      }
      if (job.data.attempts >= 5) {
        tx.update(ref, {
          status: 'FAILED',
          failureCode: 'ONBOARDING_RETRY_EXHAUSTED',
          leaseId: null,
          leaseUntil: null,
        });
        return null;
      }
      tx.update(ref, {
        status: 'RUNNING',
        attempts: job.data.attempts + 1,
        leaseId,
        leaseUntil: new Date(this.now().getTime() + 60_000).toISOString(),
        nextAttemptAt: new Date(this.now().getTime() + 60_000).toISOString(),
      });
      return job.data;
    });
    if (claimed === null) return;
    let failureCode: string | null = null;
    try {
      await new FirebaseUidIdentityProvider(this.auth).ensure(claimed.uid);
      await this.credentials.request('activation', claimed.email);
    } catch (error: unknown) {
      failureCode =
        error instanceof BackendError &&
        error.code === 'MAIL_PROVIDER_NOT_CONFIGURED'
          ? error.code
          : 'OWNER_ONBOARDING_FAILED';
    }
    await conditionalTransaction(this.db, async (tx) => {
      const job = onboardingRecordSchema.safeParse((await tx.get(ref)).data());
      if (!job.success || job.data.leaseId !== leaseId) return;
      tx.update(ref, {
        status:
          failureCode === null
            ? 'READY'
            : job.data.attempts >= 5
              ? 'FAILED'
              : 'PENDING',
        failureCode,
        attemptedAt: this.now().toISOString(),
        leaseId: null,
        leaseUntil: null,
        nextAttemptAt: new Date(
          this.now().getTime() +
            Math.min(3600, 30 * 2 ** job.data.attempts) * 1000,
        ).toISOString(),
      });
    });
  }
  async drain(): Promise<void> {
    const jobs = await this.db
      .collection('clinicOnboarding')
      .where('status', 'in', ['PENDING', 'RUNNING'])
      .where('nextAttemptAt', '<=', this.now().toISOString())
      .orderBy('nextAttemptAt')
      .limit(25)
      .get();
    for (const doc of jobs.docs) await this.run(doc.id);
  }
}
