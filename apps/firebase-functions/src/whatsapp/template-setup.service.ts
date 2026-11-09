import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { Argon2PasswordHasher } from '@clinic/security';
import {
  reconcileTemplateSetupSchema,
  whatsappTemplateSetupReviewSchema,
} from '@clinic/contracts';
import type { FirebaseActor } from '../identity/access.service.js';
import { userRecordSchema } from '../identity/identity-record.js';
import { AuthRateLimiter } from '../identity/auth-rate-limiter.js';
import {
  templateError,
  type FirebaseTemplateCatalogueService,
} from './template-catalogue.service.js';
import {
  templateIdentity,
  type TemplateBlueprint,
} from './template-records.js';
import { scopedMessageKey } from './message-records.js';
import {
  templateSetupJobSchema,
  setupClaimSchema,
  templateMutationClaimSchema,
  setupOptionKey,
  setupPurposeKey,
  setupResult,
  type TemplateSetupJob,
} from './template-setup-records.js';

export class FirebaseTemplateSetupService {
  private readonly limiter: AuthRateLimiter;
  constructor(
    readonly catalogue: FirebaseTemplateCatalogueService,
    private readonly hasher = new Argon2PasswordHasher(),
  ) {
    this.limiter = new AuthRateLimiter(catalogue.db, () =>
      catalogue.now().getTime(),
    );
  }
  get db() {
    return this.catalogue.db;
  }
  get now() {
    return this.catalogue.now;
  }
  ref(id: string) {
    return this.db.doc('whatsappTemplateSetupJobs/' + id);
  }
  optionRef(cid: string, key: string) {
    return this.db.doc(`clinics/${cid}/templateSetupClaims/${key}`);
  }
  purposeRef(cid: string, key: string) {
    return this.db.doc(`clinics/${cid}/templatePurposeClaims/${key}`);
  }
  mutationRef(key: string) {
    return this.db.doc('whatsappTemplateMutationClaims/' + key);
  }
  hash(bp: TemplateBlueprint) {
    return scopedMessageKey(JSON.stringify(bp));
  }
  async load(tx: ConditionalTransaction, id: string, cid?: string) {
    const doc = await tx.get(this.ref(id));
    if (!doc.exists)
      throw templateError('WHATSAPP_TEMPLATE_SETUP_NOT_FOUND', 404);
    const job = templateSetupJobSchema.parse(doc.data());
    if (job.id !== id || (cid !== undefined && job.clinicId !== cid))
      throw templateError('WHATSAPP_TEMPLATE_SETUP_NOT_FOUND', 404);
    if (
      job.identity !==
        templateIdentity(
          job.providerAppId,
          job.wabaId,
          job.input.name,
          job.input.languageCode,
        ) ||
      job.optionKey !==
        setupOptionKey(job.providerAppId, job.wabaId, job.optionId) ||
      job.purposeKey !==
        setupPurposeKey(job.providerAppId, job.wabaId, job.input.purpose)
    )
      throw templateError('WHATSAPP_TEMPLATE_SETUP_INCONSISTENT', 503);
    return job;
  }
  async source(tx: ConditionalTransaction, job: TemplateSetupJob) {
    const user = userRecordSchema.parse(
      (await tx.get(this.db.doc('users/' + job.actor.uid))).data(),
    );
    if (user.profile.id !== job.actor.userId)
      throw templateError('WHATSAPP_TEMPLATE_AUTHORITY_CHANGED');
    const actor: FirebaseActor = {
      uid: job.actor.uid,
      sessionId: job.actor.sessionId,
      issuedAt: job.actor.issuedAt,
      user: user.profile,
    };
    const source = await this.catalogue.source(tx, actor, job.clinicId, job);
    const bp = (await this.catalogue.directory(tx)).find(
      (item) => item.id === job.optionId && item.isActive,
    );
    if (
      !bp ||
      this.hash(bp) !== job.blueprintHash ||
      JSON.stringify(bp.input) !== JSON.stringify(job.input)
    )
      throw templateError('WHATSAPP_TEMPLATE_CONFIGURATION_CHANGED');
    return { ...source, actor, bp };
  }
  async locks(tx: ConditionalTransaction, job: TemplateSetupJob) {
    const optionRef = this.optionRef(job.clinicId, job.optionKey),
      purposeRef = this.purposeRef(job.clinicId, job.purposeKey),
      mutationRef = this.mutationRef(job.identity);
    const [optionDoc, purposeDoc, mutationDoc, clinic] = await tx.getAll(
      optionRef,
      purposeRef,
      mutationRef,
      this.db.doc('clinics/' + job.clinicId),
    );
    const option = optionDoc?.exists
        ? setupClaimSchema.parse(optionDoc.data())
        : null,
      purpose = purposeDoc?.exists
        ? setupClaimSchema.parse(purposeDoc.data())
        : null,
      mutation = mutationDoc?.exists
        ? templateMutationClaimSchema.parse(mutationDoc.data())
        : null;
    if (
      (option &&
        (option.clinicId !== job.clinicId || option.key !== job.optionKey)) ||
      (purpose &&
        (purpose.clinicId !== job.clinicId ||
          purpose.key !== job.purposeKey)) ||
      (mutation &&
        (mutation.key !== job.identity ||
          mutation.providerAppId !== job.providerAppId ||
          mutation.wabaId !== job.wabaId ||
          (mutation.jobId === job.id && mutation.clinicId !== job.clinicId)))
    )
      throw templateError('WHATSAPP_TEMPLATE_SETUP_INCONSISTENT', 503);
    return {
      optionRef,
      purposeRef,
      mutationRef,
      option,
      purpose,
      mutation,
      clinicExists: clinic?.exists === true,
    };
  }
  audit(
    tx: ConditionalTransaction,
    job: TemplateSetupJob,
    action: string,
    detail: Record<string, unknown> = {},
    clinicExists = true,
    actorUserId: string | null = null,
  ) {
    const data = {
      clinicId: job.clinicId,
      actorType: actorUserId === null ? 'SYSTEM' : 'USER',
      actorUserId,
      action,
      entityType: 'WHATSAPP_TEMPLATE_SETUP',
      entityId: job.id,
      after: { optionId: job.optionId, ...detail },
      createdAt: this.now().toISOString(),
    };
    if (clinicExists) {
      tx.update(this.db.doc('clinics/' + job.clinicId), {
        _templateFence: randomUUID(),
      });
      tx.create(
        this.db.doc(`clinics/${job.clinicId}/auditLogs/${randomUUID()}`),
        data,
      );
    } else tx.create(this.db.doc('platformAuditLogs/' + randomUUID()), data);
  }
  finish(
    tx: ConditionalTransaction,
    job: TemplateSetupJob,
    locks: Awaited<ReturnType<FirebaseTemplateSetupService['locks']>>,
    status: 'SUCCEEDED' | 'FAILED' | 'SUPERSEDED',
    failureCode: string | null,
    result: TemplateSetupJob['result'] = null,
    templateId: string | null = null,
    refreshRequired = false,
    releaseMutation = true,
  ) {
    tx.update(this.ref(job.id), {
      status,
      workPending: false,
      failureCode,
      result,
      templateId,
      refreshRequired,
      updatedAt: this.now().toISOString(),
    });
    if (locks.purpose?.jobId === job.id) tx.delete(locks.purposeRef);
    if (
      releaseMutation &&
      locks.mutation?.jobId === job.id &&
      locks.mutation.status === 'RESERVED'
    )
      tx.delete(locks.mutationRef);
    this.audit(
      tx,
      job,
      'WHATSAPP_TEMPLATE_SETUP_' + status,
      { failureCode, result, templateId, refreshRequired },
      locks.clinicExists,
    );
  }
  async queue(
    actor: FirebaseActor,
    cid: string,
    rawOption: unknown,
    raw: unknown,
  ) {
    const optionId = z.uuid().safeParse(rawOption);
    if (
      !optionId.success ||
      !z.strictObject({}).safeParse(raw === undefined ? {} : raw).success
    )
      throw templateError('INVALID_WHATSAPP_TEMPLATE_SETTINGS', 400);
    return conditionalTransaction(this.db, async (tx) => {
      const { row } = await this.catalogue.source(tx, actor, cid),
        bp = (await this.catalogue.directory(tx)).find(
          (item) => item.id === optionId.data && item.isActive,
        );
      if (!bp) throw templateError('WHATSAPP_MESSAGE_OPTION_NOT_FOUND', 404);
      const optionKey = setupOptionKey(row.providerAppId, row.wabaId, bp.id),
        purposeKey = setupPurposeKey(
          row.providerAppId,
          row.wabaId,
          bp.input.purpose,
        ),
        blueprintHash = this.hash(bp);
      const optionRef = this.optionRef(cid, optionKey),
        purposeRef = this.purposeRef(cid, purposeKey);
      const [previousDoc, purposeDoc] = await tx.getAll(optionRef, purposeRef);
      if (previousDoc?.exists) {
        const claim = setupClaimSchema.parse(previousDoc.data());
        if (claim.clinicId !== cid || claim.key !== optionKey)
          throw templateError('WHATSAPP_TEMPLATE_SETUP_INCONSISTENT', 503);
        const prior = await this.load(tx, claim.jobId, cid);
        if (prior.optionKey !== optionKey)
          throw templateError('WHATSAPP_TEMPLATE_SETUP_INCONSISTENT', 503);
        if (
          prior.workPending ||
          prior.status === 'UNCERTAIN' ||
          (prior.status === 'SUCCEEDED' &&
            !prior.refreshRequired &&
            prior.failureCode === null &&
            prior.blueprintHash === blueprintHash &&
            prior.connectionRevision === row.revision)
        )
          return setupResult(prior, this.now().getTime());
      }
      if (purposeDoc?.exists) {
        const claim = setupClaimSchema.parse(purposeDoc.data());
        if (claim.clinicId !== cid || claim.key !== purposeKey)
          throw templateError('WHATSAPP_TEMPLATE_SETUP_INCONSISTENT', 503);
        const other = await this.load(tx, claim.jobId, cid);
        if (other.purposeKey !== purposeKey)
          throw templateError('WHATSAPP_TEMPLATE_SETUP_INCONSISTENT', 503);
        if (other.workPending || other.status === 'UNCERTAIN')
          throw templateError('WHATSAPP_MESSAGE_OPTION_PURPOSE_BUSY');
      }
      const at = this.now().toISOString(),
        id = randomUUID();
      const job = templateSetupJobSchema.parse({
        id,
        optionId: bp.id,
        clinicId: cid,
        connectionId: row.id,
        connectionRevision: row.revision,
        providerAppId: row.providerAppId,
        wabaId: row.wabaId,
        actor: {
          uid: actor.uid,
          userId: actor.user.id,
          sessionId: actor.sessionId,
          issuedAt: actor.issuedAt,
        },
        identity: templateIdentity(
          row.providerAppId,
          row.wabaId,
          bp.input.name,
          bp.input.languageCode,
        ),
        optionKey,
        purposeKey,
        blueprintHash,
        input: bp.input,
        phase: 'BEFORE',
        syncJobId: null,
        refreshes: 1,
        status: 'CHECKING',
        attempts: 0,
        templateId: null,
        result: null,
        refreshRequired: false,
        failureCode: null,
        workPending: true,
        nextAttemptAt: at,
        leaseId: null,
        leaseUntil: null,
        dispatchStartedAt: null,
        confirmedAt: null,
        providerFact: null,
        reconciliation: null,
        reconciliationConnectionRevision: null,
        createdAt: at,
        updatedAt: at,
      });
      // All setup reads precede the catalogue helper's atomic writes.
      const refresh = await this.catalogue.queueRefreshWithin(tx, actor, cid);
      tx.create(this.ref(id), { ...job, syncJobId: refresh.id });
      tx.set(optionRef, { jobId: id, clinicId: cid, key: optionKey });
      tx.set(purposeRef, { jobId: id, clinicId: cid, key: purposeKey });
      this.audit(
        tx,
        job,
        'WHATSAPP_TEMPLATE_SETUP_QUEUED',
        {},
        true,
        actor.user.id,
      );
      return setupResult(job, this.now().getTime());
    });
  }
  async review(actor: FirebaseActor, cid: string, rawId: unknown) {
    if (!z.uuid().safeParse(rawId).success)
      throw templateError('INVALID_WHATSAPP_TEMPLATE_SETTINGS', 400);
    return conditionalTransaction(this.db, async (tx) => {
      await this.catalogue.owner(tx, actor, cid);
      const job = await this.load(tx, String(rawId), cid),
        row = await this.catalogue.connections.load(tx, cid);
      return whatsappTemplateSetupReviewSchema.parse({
        operation: setupResult(job, this.now().getTime()),
        currentConnectionRevision: row?.revision ?? null,
        sourceConnectionRevision: job.connectionRevision,
        leaseId: job.leaseId,
        leaseUntil: job.leaseUntil,
        reconciliation: job.reconciliation,
        reconciliationConnectionRevision: job.reconciliationConnectionRevision,
      });
    });
  }
  async reconcile(
    actor: FirebaseActor,
    cid: string,
    rawId: unknown,
    raw: unknown,
  ) {
    const parsed = reconcileTemplateSetupSchema.safeParse(raw);
    if (!z.uuid().safeParse(rawId).success || !parsed.success)
      throw templateError('INVALID_WHATSAPP_TEMPLATE_SETTINGS', 400);
    const id = String(rawId),
      input = parsed.data;
    const inspected = await conditionalTransaction(this.db, async (tx) => {
      await this.catalogue.owner(tx, actor, cid);
      await this.load(tx, id, cid);
      return this.catalogue.access.currentUser(actor, tx);
    });
    await this.limiter.consume('whatsapp-template-reconcile', actor.uid);
    if (
      !inspected.passwordHash ||
      !(await this.hasher.verifySafely(inspected.passwordHash, input.password))
    )
      throw templateError('PASSWORD_CONFIRMATION_FAILED', 401);
    await conditionalTransaction(this.db, async (tx) => {
      await this.catalogue.owner(tx, actor, cid);
      const user = await this.catalogue.access.currentUser(actor, tx);
      if (
        user.passwordHash !== inspected.passwordHash ||
        user.credentialVersion !== inspected.credentialVersion
      )
        throw templateError('PASSWORD_CONFIRMATION_FAILED', 401);
      const job = await this.load(tx, id, cid),
        row = await this.catalogue.connections.load(tx, cid),
        locks = await this.locks(tx, job);
      if (job.reconciliation) {
        if (
          job.reconciliation.outcome !== input.outcome ||
          job.reconciliation.evidenceReference !== input.evidenceReference ||
          job.reconciliation.actorUserId !== actor.user.id ||
          job.reconciliation.dispatchLeaseId !== input.expectedLeaseId ||
          job.reconciliationConnectionRevision !==
            input.expectedConnectionRevision
        )
          throw templateError('WHATSAPP_TEMPLATE_RECONCILIATION_CONFLICT');
        return;
      }
      if (
        !['UNCERTAIN', 'DISPATCHING'].includes(job.status) ||
        job.attempts < 1 ||
        job.leaseId !== input.expectedLeaseId ||
        !job.leaseUntil ||
        job.leaseUntil > this.now().toISOString() ||
        (row?.revision ?? null) !== input.expectedConnectionRevision ||
        locks.mutation?.jobId !== id
      )
        throw templateError('WHATSAPP_TEMPLATE_RECONCILIATION_CONFLICT');
      const at = this.now().toISOString(),
        receipt = {
          outcome: input.outcome,
          evidenceReference: input.evidenceReference,
          actorUserId: actor.user.id,
          dispatchLeaseId: input.expectedLeaseId,
          resolvedAt: at,
        };
      if (input.outcome === 'NOT_APPLIED') {
        tx.delete(locks.mutationRef);
        this.finish(
          tx,
          job,
          locks,
          'FAILED',
          'WHATSAPP_PROVIDER_CONFIRMED_NOT_APPLIED',
          null,
          null,
          false,
          false,
        );
      } else {
        tx.update(locks.mutationRef, { status: 'CONFIRMED', updatedAt: at });
        tx.update(this.ref(id), {
          status: 'CONFIRMED',
          phase: 'AFTER',
          syncJobId: null,
          confirmedAt: at,
          result: 'RECONCILED',
          refreshRequired: true,
          workPending: true,
          nextAttemptAt: at,
          failureCode: null,
          updatedAt: at,
        });
      }
      tx.update(this.ref(id), {
        reconciliation: receipt,
        reconciliationConnectionRevision: input.expectedConnectionRevision,
      });
      this.audit(
        tx,
        job,
        'WHATSAPP_TEMPLATE_SETUP_RECONCILED',
        {
          outcome: input.outcome,
          evidenceReference: input.evidenceReference,
          requestsSettled: true,
          dispatchLeaseId: input.expectedLeaseId,
        },
        locks.clinicExists,
        actor.user.id,
      );
    });
    return this.review(actor, cid, id);
  }
}
