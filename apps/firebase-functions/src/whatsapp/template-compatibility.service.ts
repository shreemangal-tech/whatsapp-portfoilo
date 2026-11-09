import { randomUUID } from 'node:crypto';
import { conditionalTransaction } from '@clinic/firestore';
import {
  providerMessageRefreshSchema,
  providerMessageOptionSchema,
} from '@clinic/contracts';
import type { FirebaseActor } from '../identity/access.service.js';
import { BackendError } from '../errors.js';
import type { FirebaseTemplateCatalogueService } from './template-catalogue.service.js';
import type { FirebaseTemplateSetupService } from './template-setup.service.js';
import type { FirebaseTemplateSyncWorker } from './template-sync-worker.service.js';
import type { FirebaseTemplateSetupWorker } from './template-setup-worker.service.js';
import { templateSyncJobSchema } from './template-records.js';

export class FirebaseTemplateCompatibility {
  constructor(
    readonly catalogue: FirebaseTemplateCatalogueService,
    readonly setup: FirebaseTemplateSetupService,
    readonly syncWorker: FirebaseTemplateSyncWorker,
    readonly setupWorker: FirebaseTemplateSetupWorker,
    readonly budgetMs = 45000,
  ) {}
  private pending(
    cid: string,
    id: string,
    setup: boolean,
    code = 'WHATSAPP_TEMPLATE_OPERATION_IN_PROGRESS',
  ): never {
    throw new BackendError(
      503,
      code,
      'Template processing has not completed. Check the operation before retrying.',
      {
        operationId: id,
        progressUrl: `/api/v1/platform/clinics/${cid}/whatsapp/${setup ? 'template-setups' : 'template-operations'}/${id}`,
      },
    );
  }
  private async driveSync(
    actor: FirebaseActor,
    cid: string,
    id: string,
    started: number,
  ) {
    for (
      let i = 0;
      i < 21 && performance.now() - started < this.budgetMs;
      i++
    ) {
      const before = await this.catalogue.status(actor, cid, id);
      if (['SUCCEEDED', 'FAILED', 'SUPERSEDED'].includes(before.status))
        return before;
      await this.syncWorker.run(id);
      const after = await this.catalogue.status(actor, cid, id);
      if (
        after.status === 'SUCCEEDED' ||
        after.status === 'FAILED' ||
        after.status === 'SUPERSEDED'
      )
        return after;
      if (JSON.stringify(after) === JSON.stringify(before)) return after;
    }
    return this.catalogue.status(actor, cid, id);
  }
  async refresh(actor: FirebaseActor, cid: string, raw: unknown) {
    const started = performance.now(),
      queued = await this.catalogue.queueRefresh(actor, cid, raw),
      done = await this.driveSync(actor, cid, queued.id, started);
    if (done.status !== 'SUCCEEDED')
      this.pending(cid, queued.id, false, done.failureCode ?? undefined);
    return conditionalTransaction(this.catalogue.db, async (tx) => {
      const job = templateSyncJobSchema.parse(
        (
          await tx.get(
            this.catalogue.db.doc('whatsappTemplateSyncJobs/' + queued.id),
          )
        ).data(),
      );
      await this.catalogue.source(tx, actor, cid, job);
      const data = await this.catalogue.read(tx, cid);
      if (
        job.clinicId !== cid ||
        job.id !== queued.id ||
        job.status !== 'SUCCEEDED' ||
        !data.trusted ||
        data.state?.activeSnapshot !== queued.id ||
        !data.state.synchronizedAt
      )
        this.pending(
          cid,
          queued.id,
          false,
          'WHATSAPP_TEMPLATE_SNAPSHOT_CHANGED',
        );
      const result = providerMessageRefreshSchema.parse({
        options: await this.catalogue.optionsWithin(tx, cid, data),
        templates: this.catalogue.evidenceFor(data),
        synchronizedAt: data.state.synchronizedAt,
      });
      tx.update(this.catalogue.db.doc('clinics/' + cid), {
        _templateFence: randomUUID(),
      });
      return result;
    });
  }
  async configure(
    actor: FirebaseActor,
    cid: string,
    optionId: string,
    raw: unknown,
  ) {
    const started = performance.now(),
      queued = await this.setup.queue(actor, cid, optionId, raw);
    // A retained retry still reconciles current provider facts before returning
    // an existing option. The durable create claim remains unchanged.
    if (queued.status === 'SUCCEEDED') await this.refresh(actor, cid, {});
    for (
      let i = 0;
      i < 50 && performance.now() - started < this.budgetMs;
      i++
    ) {
      const before = (await this.setup.review(actor, cid, queued.id)).operation;
      if (
        ['SUCCEEDED', 'FAILED', 'SUPERSEDED', 'UNCERTAIN'].includes(
          before.status,
        )
      )
        break;
      const stored = await conditionalTransaction(this.catalogue.db, (tx) =>
        this.setup.load(tx, queued.id, cid),
      );
      let syncChanged = false;
      if (stored.syncJobId) {
        const syncBefore = await this.catalogue.status(
          actor,
          cid,
          stored.syncJobId,
        );
        const syncAfter = await this.driveSync(
          actor,
          cid,
          stored.syncJobId,
          started,
        );
        syncChanged = JSON.stringify(syncAfter) !== JSON.stringify(syncBefore);
      }
      await this.setupWorker.run(queued.id);
      const after = (await this.setup.review(actor, cid, queued.id)).operation;
      if (!syncChanged && JSON.stringify(after) === JSON.stringify(before)) {
        const current = await conditionalTransaction(this.catalogue.db, (tx) =>
          this.setup.load(tx, queued.id, cid),
        );
        if (current.syncJobId === stored.syncJobId) break;
      }
    }
    return conditionalTransaction(this.catalogue.db, async (tx) => {
      const job = await this.setup.load(tx, queued.id, cid);
      await this.catalogue.source(tx, actor, cid, job);
      if (
        job.status !== 'SUCCEEDED' ||
        job.refreshRequired ||
        job.failureCode ||
        !job.templateId
      )
        this.pending(
          cid,
          job.id,
          true,
          job.failureCode ??
            (job.status === 'UNCERTAIN'
              ? 'WHATSAPP_TEMPLATE_SETUP_UNCERTAIN'
              : undefined),
        );
      const data = await this.catalogue.read(tx, cid);
      if (!data.trusted)
        this.pending(cid, job.id, true, 'WHATSAPP_TEMPLATE_REFRESH_REQUIRED');
      const currentBp = (await this.catalogue.directory(tx)).find(
        (bp) => bp.id === optionId && bp.isActive,
      );
      if (!currentBp || this.setup.hash(currentBp) !== job.blueprintHash)
        this.pending(
          cid,
          job.id,
          true,
          'WHATSAPP_TEMPLATE_CONFIGURATION_CHANGED',
        );
      const option = (await this.catalogue.optionsWithin(tx, cid, data)).find(
        (row) => row.id === optionId,
      );
      if (option?.configuredTemplateId !== job.templateId)
        this.pending(
          cid,
          job.id,
          true,
          'WHATSAPP_TEMPLATE_CONFIGURATION_REVIEW_REQUIRED',
        );
      const result = providerMessageOptionSchema.parse(option);
      tx.update(this.catalogue.db.doc('clinics/' + cid), {
        _templateFence: randomUUID(),
      });
      return result;
    });
  }
}
