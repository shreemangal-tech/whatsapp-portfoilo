import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  MessagingProviderError,
  isKnownRejectedMutation,
  type MessagingProvider,
  type ProviderTemplate,
} from '@clinic/whatsapp';
import { BackendError } from '../errors.js';
import { templateSyncJobSchema } from './template-records.js';
import { templateError } from './template-catalogue.service.js';
import {
  templateSetupJobSchema,
  templateCreationContentKey,
  setupProviderFactSchema,
  type TemplateSetupJob,
} from './template-setup-records.js';
import { bindObservedSetup } from './template-setup-binding.js';
import type { FirebaseTemplateSetupService } from './template-setup.service.js';

type Locks = Awaited<ReturnType<FirebaseTemplateSetupService['locks']>>;
export class FirebaseTemplateSetupWorker {
  constructor(
    readonly service: FirebaseTemplateSetupService,
    private readonly provider: Pick<MessagingProvider, 'createTemplate'> | null,
  ) {}

  private uncertain(
    tx: ConditionalTransaction,
    job: TemplateSetupJob,
    locks: Locks,
    code: string,
  ) {
    if (locks.mutation?.jobId !== job.id)
      throw templateError('WHATSAPP_TEMPLATE_SETUP_INCONSISTENT', 503);
    const at = this.service.now().toISOString();
    tx.update(this.service.ref(job.id), {
      status: 'UNCERTAIN',
      failureCode: code,
      workPending: false,
      updatedAt: at,
    });
    tx.update(locks.mutationRef, { status: 'UNCERTAIN', updatedAt: at });
    this.service.audit(
      tx,
      job,
      'WHATSAPP_TEMPLATE_SETUP_UNCERTAIN',
      { failureCode: code, leaseId: job.leaseId },
      locks.clinicExists,
    );
  }
  private async refresh(
    tx: ConditionalTransaction,
    job: TemplateSetupJob,
    actor: Awaited<ReturnType<FirebaseTemplateSetupService['source']>>['actor'],
    locks: Locks,
  ) {
    if (job.refreshes >= 12) {
      if (job.phase === 'AFTER')
        this.service.finish(
          tx,
          job,
          locks,
          'SUCCEEDED',
          'WHATSAPP_TEMPLATE_REFRESH_REQUIRED',
          job.result,
          null,
          true,
          false,
        );
      else
        this.service.finish(
          tx,
          job,
          locks,
          'FAILED',
          'WHATSAPP_TEMPLATE_REFRESH_EXHAUSTED',
        );
      return;
    }
    const refresh = await this.service.catalogue.queueRefreshWithin(
      tx,
      actor,
      job.clinicId,
    );
    tx.update(this.service.ref(job.id), {
      syncJobId: refresh.id,
      refreshes: job.refreshes + 1,
      updatedAt: this.service.now().toISOString(),
    });
  }
  private async prepare(id: string) {
    const s = this.service;
    return conditionalTransaction(s.db, async (tx) => {
      if (!(await tx.get(s.ref(id))).exists) return null;
      const job = await s.load(tx, id);
      if (!job.workPending || job.nextAttemptAt > s.now().toISOString())
        return null;
      const locks = await s.locks(tx, job);
      if (job.status === 'DISPATCHING') {
        if (job.leaseUntil !== null && job.leaseUntil > s.now().toISOString())
          return null;
        this.uncertain(tx, job, locks, 'WHATSAPP_TEMPLATE_DISPATCH_EXPIRED');
        return null;
      }
      if (!['CHECKING', 'CONFIRMED'].includes(job.status)) return null;
      let source;
      try {
        if (!this.provider)
          throw templateError('WHATSAPP_PROVIDER_NOT_CONFIGURED', 503);
        source = await s.source(tx, job);
        if (locks.option?.jobId !== id || locks.purpose?.jobId !== id)
          throw templateError('WHATSAPP_TEMPLATE_SETUP_INCONSISTENT', 503);
      } catch (error) {
        const code =
          error instanceof BackendError
            ? error.code
            : 'WHATSAPP_TEMPLATE_DATA_INVALID';
        if (job.phase === 'AFTER')
          s.finish(
            tx,
            job,
            locks,
            'SUCCEEDED',
            'WHATSAPP_TEMPLATE_REFRESH_REQUIRED',
            job.result,
            null,
            true,
            false,
          );
        else s.finish(tx, job, locks, 'SUPERSEDED', code);
        return null;
      }
      if (job.syncJobId === null) {
        await this.refresh(tx, job, source.actor, locks);
        return null;
      }
      const syncDoc = await tx.get(
        s.db.doc('whatsappTemplateSyncJobs/' + job.syncJobId),
      );
      const sync = syncDoc.exists
        ? templateSyncJobSchema.parse(syncDoc.data())
        : null;
      if (
        sync?.id !== job.syncJobId ||
        sync.clinicId !== job.clinicId ||
        sync.connectionId !== job.connectionId ||
        sync.providerAppId !== job.providerAppId ||
        sync.wabaId !== job.wabaId ||
        sync.connectionRevision !== job.connectionRevision
      )
        throw templateError('WHATSAPP_TEMPLATE_SETUP_INCONSISTENT', 503);
      if (sync.workPending) return null;
      if (sync.status !== 'SUCCEEDED') {
        if (job.phase === 'AFTER')
          s.finish(
            tx,
            job,
            locks,
            'SUCCEEDED',
            'WHATSAPP_TEMPLATE_REFRESH_REQUIRED',
            job.result,
            null,
            true,
            false,
          );
        else
          s.finish(
            tx,
            job,
            locks,
            'FAILED',
            sync.failureCode ?? 'WHATSAPP_TEMPLATE_REFRESH_FAILED',
          );
        return null;
      }
      const data = await s.catalogue.read(tx, job.clinicId);
      if (!data.trusted) {
        await this.refresh(tx, job, source.actor, locks);
        return null;
      }
      const existing = data.rows.find(
        (item) => item.binding.identity === job.identity,
      );
      const purposeOccupied = data.rows.some(
        (item) =>
          item.binding.id !== existing?.binding.id &&
          item.binding.purpose === job.input.purpose &&
          item.binding.isActive,
      );
      if (job.phase === 'AFTER') {
        let linked = existing?.binding.blueprintId === job.optionId;
        if (
          existing?.fact &&
          !linked &&
          !purposeOccupied &&
          existing.binding.blueprintId === null &&
          data.state?.activeSnapshot
        )
          linked = await bindObservedSetup(
            tx,
            s,
            job,
            source.bp,
            data.state.activeSnapshot,
            existing.binding.id,
            job.id,
          );
        s.finish(
          tx,
          job,
          locks,
          'SUCCEEDED',
          existing?.fact
            ? linked
              ? null
              : 'WHATSAPP_TEMPLATE_CONFIGURATION_REVIEW_REQUIRED'
            : 'WHATSAPP_TEMPLATE_REFRESH_REQUIRED',
          job.result,
          existing?.binding.id ?? null,
          !existing?.fact,
          false,
        );
        return null;
      }
      if (existing) {
        let linked = existing.binding.blueprintId === job.optionId;
        if (
          !linked &&
          !purposeOccupied &&
          existing.fact &&
          existing.binding.blueprintId === null &&
          data.state?.activeSnapshot &&
          locks.mutation?.status === 'CONFIRMED'
        ) {
          const priorDoc = await tx.get(s.ref(locks.mutation.jobId));
          const prior = priorDoc.exists
            ? await s.load(tx, locks.mutation.jobId)
            : null;
          const confirmed =
            prior?.clinicId === locks.mutation.clinicId &&
            prior.identity === job.identity &&
            prior.providerAppId === job.providerAppId &&
            prior.wabaId === job.wabaId &&
            prior.phase === 'AFTER' &&
            ((prior.result === 'CREATED' && prior.providerFact !== null) ||
              (prior.result === 'RECONCILED' &&
                prior.reconciliation?.outcome === 'APPLIED'));
          if (
            confirmed &&
            templateCreationContentKey(prior.input) ===
              templateCreationContentKey(job.input)
          )
            linked = await bindObservedSetup(
              tx,
              s,
              job,
              source.bp,
              data.state.activeSnapshot,
              existing.binding.id,
              prior.id,
            );
        }
        if (!linked)
          s.finish(tx, job, locks, 'FAILED', 'WHATSAPP_TEMPLATE_NAME_CONFLICT');
        else
          s.finish(
            tx,
            job,
            locks,
            'SUCCEEDED',
            null,
            'EXISTING',
            existing.binding.id,
          );
        return null;
      }
      if (purposeOccupied) {
        s.finish(
          tx,
          job,
          locks,
          'FAILED',
          'WHATSAPP_MESSAGE_OPTION_PURPOSE_ALREADY_SETUP',
        );
        return null;
      }
      if (
        locks.mutation &&
        (locks.mutation.jobId !== id || locks.mutation.status !== 'RESERVED')
      ) {
        s.finish(tx, job, locks, 'FAILED', 'WHATSAPP_TEMPLATE_ACCOUNT_BUSY');
        return null;
      }
      if (job.attempts >= 5) {
        s.finish(tx, job, locks, 'FAILED', 'WHATSAPP_TEMPLATE_RETRY_EXHAUSTED');
        return null;
      }
      const at = s.now().toISOString(),
        lease = randomUUID(),
        until = new Date(s.now().getTime() + 120000).toISOString();
      const claimed = templateSetupJobSchema.parse({
        ...job,
        status: 'DISPATCHING',
        attempts: job.attempts + 1,
        leaseId: lease,
        leaseUntil: until,
        dispatchStartedAt: at,
        nextAttemptAt: until,
        failureCode: null,
        updatedAt: at,
      });
      tx.set(locks.mutationRef, {
        jobId: id,
        clinicId: job.clinicId,
        key: job.identity,
        status: 'RESERVED',
        providerAppId: job.providerAppId,
        wabaId: job.wabaId,
        updatedAt: at,
      });
      tx.update(s.catalogue.stateRef(job.clinicId), { trusted: false });
      tx.set(s.ref(id), claimed);
      s.audit(tx, job, 'WHATSAPP_TEMPLATE_SETUP_DISPATCHING', {
        attempt: claimed.attempts,
        leaseId: lease,
      });
      return { job: claimed, token: source.credentials.accessToken };
    });
  }
  async run(id: string) {
    if (!z.uuid().safeParse(id).success) return;
    const claim = await this.prepare(id);
    if (!claim) return;
    let fact: ProviderTemplate;
    try {
      if (!this.provider)
        throw templateError('WHATSAPP_PROVIDER_NOT_CONFIGURED', 503);
      const input = claim.job.input;
      const observed = setupProviderFactSchema.parse(
        await this.provider.createTemplate({
          accessToken: claim.token,
          businessAccountId: claim.job.wabaId,
          name: input.name,
          languageCode: input.languageCode,
          category: input.category,
          bodyText: input.bodyText,
          exampleValues: input.exampleValues,
          ...(input.footerText === undefined
            ? {}
            : { footerText: input.footerText }),
        }),
      );
      if (
        Buffer.byteLength(JSON.stringify(observed)) > 64000 ||
        observed.name !== input.name ||
        observed.languageCode !== input.languageCode
      )
        throw templateError('WHATSAPP_TEMPLATE_RESPONSE_INVALID');
      fact = {
        name: observed.name,
        languageCode: observed.languageCode,
        status: observed.status,
        components: observed.components,
        ...(observed.category === undefined
          ? {}
          : { category: observed.category }),
      };
    } catch (error) {
      await this.rejected(claim.job, error);
      return;
    }
    // Do not classify journal/projection failures as a rejected provider mutation.
    await this.acknowledge(claim.job, fact);
    await this.run(id);
  }
  private async acknowledge(
    dispatch: TemplateSetupJob,
    fact: ProviderTemplate,
  ) {
    const s = this.service;
    await conditionalTransaction(s.db, async (tx) => {
      const job = await s.load(tx, dispatch.id),
        locks = await s.locks(tx, job);
      if (
        !['DISPATCHING', 'UNCERTAIN'].includes(job.status) ||
        job.leaseId !== dispatch.leaseId ||
        job.reconciliation
      )
        return;
      if (locks.mutation?.jobId !== job.id)
        throw templateError('WHATSAPP_TEMPLATE_SETUP_INCONSISTENT', 503);
      const at = s.now().toISOString();
      tx.update(locks.mutationRef, { status: 'CONFIRMED', updatedAt: at });
      tx.update(s.ref(job.id), {
        status: 'CONFIRMED',
        phase: 'AFTER',
        syncJobId: null,
        providerFact: fact,
        confirmedAt: at,
        result: 'CREATED',
        refreshRequired: true,
        workPending: true,
        nextAttemptAt: at,
        failureCode: null,
        updatedAt: at,
      });
      s.audit(
        tx,
        job,
        'WHATSAPP_TEMPLATE_SETUP_CONFIRMED',
        { leaseId: dispatch.leaseId },
        locks.clinicExists,
      );
    });
  }
  private async rejected(dispatch: TemplateSetupJob, error: unknown) {
    const s = this.service;
    await conditionalTransaction(s.db, async (tx) => {
      const job = await s.load(tx, dispatch.id),
        locks = await s.locks(tx, job);
      if (
        !['DISPATCHING', 'UNCERTAIN'].includes(job.status) ||
        job.leaseId !== dispatch.leaseId ||
        job.reconciliation
      )
        return;
      const known = isKnownRejectedMutation(error);
      const code =
        error instanceof MessagingProviderError || error instanceof BackendError
          ? error.code
          : 'WHATSAPP_TEMPLATE_OUTCOME_UNKNOWN';
      if (!known) {
        this.uncertain(tx, job, locks, code);
        return;
      }
      if (locks.mutation?.jobId !== job.id)
        throw templateError('WHATSAPP_TEMPLATE_SETUP_INCONSISTENT', 503);
      const requested = error.details.retryAfterSeconds;
      const delay = Math.max(
        10 * 2 ** (job.attempts - 1),
        Number.isFinite(requested) ? (requested ?? 0) : 0,
      );
      if (error.retryable && job.attempts < 5 && delay <= 600) {
        const at = s.now().toISOString();
        tx.update(locks.mutationRef, { status: 'RESERVED', updatedAt: at });
        tx.update(s.ref(job.id), {
          status: 'CHECKING',
          phase: 'BEFORE',
          syncJobId: null,
          leaseId: null,
          leaseUntil: null,
          failureCode: code,
          nextAttemptAt: new Date(
            s.now().getTime() + delay * 1000,
          ).toISOString(),
          updatedAt: at,
        });
        s.audit(
          tx,
          job,
          'WHATSAPP_TEMPLATE_SETUP_RETRY_SCHEDULED',
          { failureCode: code, delaySeconds: delay },
          locks.clinicExists,
        );
      } else {
        tx.delete(locks.mutationRef);
        s.finish(tx, job, locks, 'FAILED', code, null, null, false, false);
      }
    });
  }
  async drain() {
    const s = this.service;
    const due = await s.db
      .collection('whatsappTemplateSetupJobs')
      .where('workPending', '==', true)
      .where('nextAttemptAt', '<=', s.now().toISOString())
      .orderBy('nextAttemptAt')
      .limit(25)
      .get();
    await Promise.all(due.docs.map((doc) => this.run(doc.id)));
  }
  async wakeSync(id: string) {
    if (!z.uuid().safeParse(id).success) return;
    const rows = await this.service.db
      .collection('whatsappTemplateSetupJobs')
      .where('syncJobId', '==', id)
      .where('workPending', '==', true)
      .limit(25)
      .get();
    await Promise.all(rows.docs.map((doc) => this.run(doc.id)));
  }
}
