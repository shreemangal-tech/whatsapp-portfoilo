import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { Argon2PasswordHasher } from '@clinic/security';
import {
  permanentDeletionSchema,
  deletionResultSchema,
} from '@clinic/contracts';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { BackendError } from '../errors.js';
import { DeletionReader } from './deletion-reader.js';
import {
  deletionId,
  deletionResource,
  deletionQuerySchema,
  deletionInvalid,
  deletionBlocked,
  deletionDataInvalid,
} from './deletion-records.js';
import { nativePatientSchema } from '../patients/patient-records.js';
import { purgingContactKey } from '../whatsapp/purged-messages.js';
import {
  purgeClaimKey,
  purgeClaimSchema,
  purgeJobSchema,
  purgeProgressSchema,
} from './purge-records.js';
import type { FirebasePurgeWorker } from './purge-worker.js';

export class FirebasePermanentDeletion {
  constructor(
    readonly db: Firestore,
    readonly access: FirebaseAccessService,
    readonly worker: FirebasePurgeWorker,
    readonly passwords = new Argon2PasswordHasher(),
  ) {}
  async progress(actor: FirebaseActor, rawId: unknown) {
    const id = deletionId(rawId);
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.requirePlatformOwner(actor, tx);
      const doc = await tx.get(this.db.doc('recordPurgeJobs/' + id));
      if (!doc.exists)
        throw new BackendError(
          404,
          'DELETION_JOB_NOT_FOUND',
          'Deletion job not found.',
        );
      const job = purgeJobSchema.parse(doc.data());
      if (job.id !== id) throw deletionDataInvalid();
      return purgeProgressSchema.parse({
        jobId: id,
        resource: job.resource,
        id: job.targetId,
        status: job.status,
        deletedRecords: job.deletedCount,
        stage: job.lastStage,
        failureCode: job.failureCode,
        updatedAt: job.updatedAt,
      });
    });
  }
  async permanent(
    actor: FirebaseActor,
    rawResource: unknown,
    rawId: unknown,
    rawQuery: unknown,
    body: unknown,
  ) {
    await this.access.requirePlatformOwner(actor);
    const resource = deletionResource(rawResource),
      id = deletionId(rawId),
      query = deletionQuerySchema.safeParse(rawQuery ?? {}),
      input = permanentDeletionSchema.strict().safeParse(body);
    if (
      !query.success ||
      query.data.after !== undefined ||
      query.data.archived !== undefined
    )
      throw deletionInvalid();
    if (!input.success)
      throw new BackendError(
        400,
        'DELETION_CONFIRMATION_REQUIRED',
        'Enter your current password and type DELETE PERMANENTLY.',
      );
    const root = resource === 'clinics' || resource === 'plans';
    if (!root && !query.data.clinicId)
      throw new BackendError(
        400,
        'CLINIC_SCOPE_REQUIRED',
        'Choose a clinic for these records.',
      );
    if (root && query.data.clinicId) throw deletionInvalid();
    const cid =
        resource === 'clinics'
          ? id
          : resource === 'plans'
            ? null
            : deletionId(query.data.clinicId),
      owner = await this.access.currentUser(actor);
    if (
      !owner.passwordHash ||
      !(await this.passwords.verifySafely(
        owner.passwordHash,
        input.data.password,
      ))
    )
      throw new BackendError(
        403,
        'DELETION_PASSWORD_INVALID',
        'Your current password could not be verified.',
      );
    const jobId = await conditionalTransaction(this.db, async (tx) => {
      await this.access.requirePlatformOwner(actor, tx);
      const fresh = await this.access.currentUser(actor, tx);
      if (
        fresh.passwordHash !== owner.passwordHash ||
        fresh.credentialVersion !== owner.credentialVersion
      )
        throw new BackendError(
          403,
          'DELETION_PASSWORD_INVALID',
          'Your current password could not be verified.',
        );
      const claimRef = this.db.doc(
          'recordPurgeClaims/' + purgeClaimKey(resource, cid, id),
        ),
        claimDoc = await tx.get(claimRef);
      if (claimDoc.exists) {
        const claim = purgeClaimSchema.parse(claimDoc.data());
        if (
          claim.resource !== resource ||
          claim.targetId !== id ||
          claim.clinicId !== cid
        )
          throw deletionDataInvalid();
        const ref = this.db.doc('recordPurgeJobs/' + claim.jobId),
          job = purgeJobSchema.parse((await tx.get(ref)).data());
        if (
          job.resource !== resource ||
          job.targetId !== id ||
          job.clinicId !== cid
        )
          throw deletionDataInvalid();
        if (job.status === 'FAILED') {
          const at = new Date().toISOString();
          tx.update(ref, {
            status: 'PENDING',
            workPending: true,
            failureCode: null,
            nextAttemptAt: at,
            updatedAt: at,
          });
          tx.create(this.db.doc('platformAuditLogs/' + randomUUID()), {
            actorType: 'USER',
            actorUserId: actor.user.id,
            action: 'RECORD_PERMANENT_DELETION_RESUMED',
            entityType: resource,
            entityId: id,
            clinicId: cid,
            jobId: job.id,
            createdAt: at,
          });
        }
        return job.id;
      }
      const gate = this.db.doc(
        resource === 'plans' ? 'plans/' + id : 'clinics/' + (cid ?? ''),
      );
      await tx.get(gate);
      if (cid && resource !== 'clinics')
        await this.access.platformClinic(tx, actor, cid);
      const reader = new DeletionReader(this.db, tx, new Date()),
        current = await reader.preview(resource, id, cid ?? '');
      if (!current.permanentAllowed) throw deletionBlocked(current.blockers);
      const loaded = await reader.load(resource, id, cid ?? ''),
        data = (await tx.get(loaded.ref)).data();
      if (resource === 'clinics') await this.worker.assertClinicIdle(tx, id);
      const at = new Date().toISOString(),
        proposed = randomUUID();
      const patient =
          resource === 'patients' ? nativePatientSchema.parse(data) : null,
        contactKey = patient
          ? purgingContactKey(cid ?? '', patient.whatsappE164)
          : null;
      if (
        contactKey &&
        (
          await tx.get(
            this.db.doc(`clinics/${cid ?? ''}/purgingContacts/${contactKey}`),
          )
        ).exists
      )
        throw deletionDataInvalid();
      const job = purgeJobSchema.parse({
        id: proposed,
        resource,
        targetId: id,
        clinicId: cid,
        targetPath: loaded.ref.path,
        actorUserId: actor.user.id,
        subjectUserId: resource === 'staff' ? deletionId(data?.userId) : null,
        status: 'PENDING',
        workPending: true,
        leaseId: null,
        leaseUntil: null,
        nextAttemptAt: at,
        createdAt: at,
        updatedAt: at,
        deletedCount: 0,
        lastStage: null,
        failureCode: null,
        edgeCursor: null,
        edgesDone: false,
        contactKey,
      });
      if (resource === 'plans' && data?.assignmentCount !== 0)
        throw deletionDataInvalid();
      tx.create(claimRef, {
        jobId: proposed,
        resource,
        targetId: id,
        clinicId: cid,
      });
      tx.create(this.db.doc('recordPurgeJobs/' + proposed), job);
      tx.update(loaded.ref, {
        purgeJobId: proposed,
        ...(resource === 'staff' ? { status: 'DISABLED' } : { deletedAt: at }),
        ...(['doctors', 'services', 'plans'].includes(resource)
          ? { isActive: false }
          : {}),
        ...(resource === 'clinics' ? { status: 'INACTIVE' } : {}),
      });
      tx.update(gate, { _deletionFence: randomUUID() });
      if (contactKey)
        tx.create(
          this.db.doc(`clinics/${cid ?? ''}/purgingContacts/${contactKey}`),
          {
            clinicId: cid,
            patientId: id,
            jobId: proposed,
          },
        );
      tx.create(this.db.doc('platformAuditLogs/' + randomUUID()), {
        actorType: 'USER',
        actorUserId: actor.user.id,
        action: 'RECORD_PERMANENT_DELETION_ACCEPTED',
        entityType: resource,
        entityId: id,
        clinicId: cid,
        jobId: proposed,
        createdAt: at,
      });
      return proposed;
    });
    await this.worker.run(jobId);
    const progress = await this.progress(actor, jobId);
    if (progress.status !== 'DONE')
      throw new BackendError(
        503,
        progress.status === 'FAILED'
          ? 'DELETION_CLEANUP_FAILED'
          : 'DELETION_IN_PROGRESS',
        progress.status === 'FAILED'
          ? 'Deletion cleanup needs review. Check the deletion job and retry.'
          : 'Deletion cleanup is continuing. Check the deletion job before retrying.',
        {
          jobId,
          progressUrl: '/api/v1/platform/record-deletion-jobs/' + jobId,
        },
      );
    return deletionResultSchema.parse({ id, resource, operation: 'permanent' });
  }
}
