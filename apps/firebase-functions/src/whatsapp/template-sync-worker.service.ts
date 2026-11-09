import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { conditionalTransaction } from '@clinic/firestore';
import {
  MessagingProviderError,
  type ListTemplatesPageInput,
  type ProviderTemplatePage,
} from '@clinic/whatsapp';
import {
  providerTemplateApproval,
  providerTemplateMatchesBlueprint,
} from '@clinic/contracts';
import { userRecordSchema } from '../identity/identity-record.js';
import { BackendError } from '../errors.js';
import { scopedMessageKey } from './message-records.js';
import {
  templateBindingSchema,
  templateFactSchema,
  templateCatalogueSchema,
  templateSyncJobSchema,
  templateIdentity,
  type TemplateSyncJob,
} from './template-records.js';
import {
  type FirebaseTemplateCatalogueService,
  templateError,
  blueprintContent,
} from './template-catalogue.service.js';

interface TemplateReader {
  listTemplatesPage(
    input: ListTemplatesPageInput,
  ): Promise<ProviderTemplatePage>;
}
const pageSchema = z.object({
  templates: z
    .array(
      z.object({
        name: z.string().regex(/^[a-z0-9_]{1,512}$/),
        languageCode: z.string().min(1).max(35),
        status: z.string().min(1).max(100),
        category: z.string().min(1).max(100).optional(),
        components: z.array(z.unknown()),
      }),
    )
    .max(100),
  nextCursor: z.string().min(1).max(2048).nullable(),
});

export class FirebaseTemplateSyncWorker {
  constructor(
    private readonly service: FirebaseTemplateCatalogueService,
    private readonly provider: TemplateReader | null,
  ) {}

  private async source(
    tx: Parameters<FirebaseTemplateCatalogueService['source']>[0],
    job: TemplateSyncJob,
  ) {
    const user = userRecordSchema.parse(
      (await tx.get(this.service.db.doc('users/' + job.actor.uid))).data(),
    );
    if (user.profile.id !== job.actor.userId)
      throw templateError('WHATSAPP_TEMPLATE_AUTHORITY_CHANGED');
    return this.service.source(
      tx,
      {
        uid: job.actor.uid,
        sessionId: job.actor.sessionId,
        issuedAt: job.actor.issuedAt,
        user: user.profile,
      },
      job.clinicId,
      job,
    );
  }
  async run(id: string) {
    if (!z.uuid().safeParse(id).success) return;
    const { db, now } = this.service,
      ref = db.doc('whatsappTemplateSyncJobs/' + id);
    const claim = await conditionalTransaction(db, async (tx) => {
      const doc = await tx.get(ref);
      if (!doc.exists) return null;
      const job = templateSyncJobSchema.parse(doc.data());
      if (
        job.id !== id ||
        !job.workPending ||
        job.nextAttemptAt > now().toISOString() ||
        (job.status === 'READING' &&
          job.leaseUntil !== null &&
          job.leaseUntil > now().toISOString())
      )
        return null;
      if (!['PENDING', 'READING'].includes(job.status)) return null;
      let source;
      try {
        if (!this.provider)
          throw templateError('WHATSAPP_PROVIDER_NOT_CONFIGURED', 503);
        source = await this.source(tx, job);
        const catalogue = templateCatalogueSchema.parse(
          (await tx.get(this.service.stateRef(job.clinicId))).data(),
        );
        if (catalogue.refreshJobId !== id)
          throw templateError('WHATSAPP_TEMPLATE_SOURCE_CHANGED');
      } catch (error) {
        await this.stopWithin(
          tx,
          job,
          error instanceof BackendError
            ? error.code
            : 'WHATSAPP_TEMPLATE_DATA_INVALID',
          true,
        );
        return null;
      }
      if (job.pageAttempts >= 5) {
        await this.stopWithin(
          tx,
          job,
          'WHATSAPP_TEMPLATE_RETRY_EXHAUSTED',
          false,
        );
        return null;
      }
      const lease = randomUUID(),
        until = new Date(now().getTime() + 120000).toISOString();
      tx.update(ref, {
        status: 'READING',
        attempts: job.attempts + 1,
        pageAttempts: job.pageAttempts + 1,
        leaseId: lease,
        leaseUntil: until,
        nextAttemptAt: until,
        updatedAt: now().toISOString(),
      });
      return { lease, job, accessToken: source.credentials.accessToken };
    });
    if (!claim) return;
    let page: z.infer<typeof pageSchema>;
    try {
      if (!this.provider)
        throw templateError('WHATSAPP_PROVIDER_NOT_CONFIGURED', 503);
      page = pageSchema.parse(
        await this.provider.listTemplatesPage({
          accessToken: claim.accessToken,
          businessAccountId: claim.job.wabaId,
          ...(claim.job.cursor === null ? {} : { after: claim.job.cursor }),
        }),
      );
      if (
        page.templates.some(
          (template) => Buffer.byteLength(JSON.stringify(template)) > 64000,
        )
      )
        throw templateError('WHATSAPP_TEMPLATE_FACT_TOO_LARGE');
      const identities = page.templates.map((template) =>
        templateIdentity(
          claim.job.providerAppId,
          claim.job.wabaId,
          template.name,
          template.languageCode,
        ),
      );
      if (new Set(identities).size !== identities.length)
        throw templateError('WHATSAPP_TEMPLATE_DUPLICATE_IDENTITY');
      if (
        page.nextCursor !== null &&
        (claim.job.pages >= 19 ||
          page.nextCursor === claim.job.cursor ||
          claim.job.seenCursors.includes(scopedMessageKey(page.nextCursor)))
      )
        throw templateError('WHATSAPP_TEMPLATE_PAGINATION_INVALID');
      await this.persist(claim.job.id, claim.lease, page);
    } catch (error) {
      const code =
        error instanceof BackendError || error instanceof MessagingProviderError
          ? error.code
          : 'WHATSAPP_TEMPLATE_SYNC_REJECTED';
      const retryable =
        error instanceof MessagingProviderError
          ? error.retryable
          : !(error instanceof BackendError || error instanceof z.ZodError);
      const wait =
        error instanceof MessagingProviderError
          ? error.details.retryAfterSeconds
          : undefined;
      await this.fail(
        id,
        claim.lease,
        code,
        retryable,
        error instanceof BackendError &&
          (error.status === 403 ||
            error.code === 'WHATSAPP_TEMPLATE_SOURCE_CHANGED'),
        wait,
      );
    }
  }

  private async stopWithin(
    tx: Parameters<FirebaseTemplateCatalogueService['source']>[0],
    job: TemplateSyncJob,
    code: string,
    superseded: boolean,
  ) {
    const stateRef = this.service.stateRef(job.clinicId),
      doc = await tx.get(stateRef);
    const state = doc.exists ? templateCatalogueSchema.parse(doc.data()) : null;
    tx.update(this.service.db.doc('whatsappTemplateSyncJobs/' + job.id), {
      status: superseded ? 'SUPERSEDED' : 'FAILED',
      workPending: false,
      failureCode: code,
      leaseId: null,
      leaseUntil: null,
      updatedAt: this.service.now().toISOString(),
    });
    if (state?.refreshJobId === job.id)
      tx.update(stateRef, { refreshJobId: null, trusted: false });
  }

  private async persist(
    id: string,
    lease: string,
    page: z.infer<typeof pageSchema>,
  ) {
    const { db, now } = this.service;
    await conditionalTransaction(db, async (tx) => {
      const ref = db.doc('whatsappTemplateSyncJobs/' + id),
        job = templateSyncJobSchema.parse((await tx.get(ref)).data());
      if (
        job.status !== 'READING' ||
        job.leaseId !== lease ||
        job.leaseUntil === null ||
        job.leaseUntil <= now().toISOString()
      )
        return;
      await this.source(tx, job);
      const stateRef = this.service.stateRef(job.clinicId),
        state = templateCatalogueSchema.parse((await tx.get(stateRef)).data());
      if (state.refreshJobId !== id)
        throw templateError('WHATSAPP_TEMPLATE_SOURCE_CHANGED');
      const blueprints = await this.service.directory(tx),
        at = now().toISOString(),
        writes: (() => void)[] = [];
      for (const providerTemplate of page.templates) {
        const identity = templateIdentity(
          job.providerAppId,
          job.wabaId,
          providerTemplate.name,
          providerTemplate.languageCode,
        );
        const claimRef = db.doc(
            `clinics/${job.clinicId}/templateIdentities/${identity}`,
          ),
          claim = await tx.get(claimRef);
        const templateId = claim.exists
          ? z
              .object({
                clinicId: z.uuid(),
                templateId: z.uuid(),
                identity: z.string(),
              })
              .parse(claim.data())
          : null;
        if (
          templateId &&
          (templateId.clinicId !== job.clinicId ||
            templateId.identity !== identity)
        )
          throw templateError('WHATSAPP_TEMPLATE_CATALOGUE_INCONSISTENT', 503);
        const bindingId = templateId?.templateId ?? randomUUID(),
          bindingRef = db.doc(
            `clinics/${job.clinicId}/messageTemplates/${bindingId}`,
          );
        const before = await tx.get(bindingRef);
        if (claim.exists !== before.exists)
          throw templateError('WHATSAPP_TEMPLATE_CATALOGUE_INCONSISTENT', 503);
        const existing = before.exists
          ? templateBindingSchema.parse(before.data())
          : null;
        if (
          existing &&
          (existing.id !== bindingId ||
            existing.clinicId !== job.clinicId ||
            existing.identity !== identity ||
            existing.providerAppId !== job.providerAppId ||
            existing.wabaId !== job.wabaId)
        )
          throw templateError('WHATSAPP_TEMPLATE_CATALOGUE_INCONSISTENT', 503);
        const factRef = this.service.facts(job.clinicId, id).doc(identity);
        if ((await tx.get(factRef)).exists)
          throw templateError('WHATSAPP_TEMPLATE_DUPLICATE_IDENTITY');
        const blueprint = !existing?.blueprintId
          ? blueprints.find(
              (bp) =>
                bp.isActive &&
                providerTemplateMatchesBlueprint(
                  providerTemplate,
                  blueprintContent(bp),
                ),
            )
          : undefined;
        const binding = templateBindingSchema.parse({
          id: bindingId,
          clinicId: job.clinicId,
          provider: 'META',
          providerAppId: job.providerAppId,
          wabaId: job.wabaId,
          identity,
          providerTemplateName: providerTemplate.name,
          languageCode: providerTemplate.languageCode,
          blueprintId: existing?.blueprintId ?? blueprint?.id ?? null,
          purpose: existing?.blueprintId
            ? existing.purpose
            : (blueprint?.input.purpose ?? existing?.purpose ?? 'UNASSIGNED'),
          parameterMappings: existing?.blueprintId
            ? existing.parameterMappings
            : (blueprint?.input.parameterMappings ??
              existing?.parameterMappings ??
              []),
          isActive: existing?.isActive ?? true,
          revision: randomUUID(),
          createdAt: existing?.createdAt ?? at,
          updatedAt: at,
          lastCategory: providerTemplate.category ?? null,
        });
        const fact = templateFactSchema.parse({
          ...providerTemplate,
          category: providerTemplate.category ?? null,
          templateId: bindingId,
          identity,
          observedAt: at,
        });
        writes.push(() => {
          if (!templateId)
            tx.create(claimRef, {
              clinicId: job.clinicId,
              templateId: bindingId,
              identity,
            });
          tx.set(bindingRef, binding);
          tx.create(factRef, fact);
        });
      }
      const count = job.templateCount + page.templates.length,
        approved =
          job.approvedCount +
          page.templates.filter(
            (item) => providerTemplateApproval(item.status) === 'APPROVED',
          ).length;
      const done = page.nextCursor === null;
      for (const write of writes) write();
      tx.update(ref, {
        status: done ? 'SUCCEEDED' : 'PENDING',
        pages: job.pages + 1,
        templateCount: count,
        approvedCount: approved,
        pageAttempts: 0,
        cursor: page.nextCursor,
        seenCursors:
          page.nextCursor === null
            ? job.seenCursors
            : [...job.seenCursors, scopedMessageKey(page.nextCursor)],
        workPending: !done,
        nextAttemptAt: at,
        failureCode: null,
        leaseId: null,
        leaseUntil: null,
        updatedAt: at,
      });
      if (done)
        tx.update(stateRef, {
          activeSnapshot: id,
          refreshJobId: null,
          trusted: true,
          count,
          approvedCount: approved,
          synchronizedAt: at,
        });
      tx.update(db.doc('clinics/' + job.clinicId), {
        _templateFence: randomUUID(),
      });
      if (done)
        tx.create(db.doc(`clinics/${job.clinicId}/auditLogs/${randomUUID()}`), {
          clinicId: job.clinicId,
          actorType: 'USER',
          actorUserId: job.actor.userId,
          action: 'WHATSAPP_TEMPLATES_SYNCED',
          entityType: 'WHATSAPP_TEMPLATE_CATALOG',
          entityId: job.clinicId,
          after: {
            operationId: id,
            templateCount: count,
            pages: job.pages + 1,
          },
          createdAt: at,
        });
    });
  }

  private async fail(
    id: string,
    lease: string | null,
    code: string,
    retryable: boolean,
    superseded: boolean,
    retryAfter?: number,
  ) {
    const { db, now } = this.service;
    await conditionalTransaction(db, async (tx) => {
      const ref = db.doc('whatsappTemplateSyncJobs/' + id),
        doc = await tx.get(ref);
      if (!doc.exists) return;
      const job = templateSyncJobSchema.parse(doc.data());
      if (!job.workPending || (lease !== null && job.leaseId !== lease)) return;
      const stateRef = this.service.stateRef(job.clinicId),
        stateDoc = await tx.get(stateRef);
      const state = stateDoc.exists
        ? templateCatalogueSchema.parse(stateDoc.data())
        : null;
      const delay = Math.max(
        5 * 2 ** job.pageAttempts,
        Number.isFinite(retryAfter) ? (retryAfter ?? 0) : 0,
      );
      const retry = retryable && job.pageAttempts < 5 && delay <= 600;
      tx.update(ref, {
        status: retry ? 'PENDING' : superseded ? 'SUPERSEDED' : 'FAILED',
        workPending: retry,
        failureCode: code,
        leaseId: null,
        leaseUntil: null,
        nextAttemptAt: new Date(
          now().getTime() + Math.min(delay, 600) * 1000,
        ).toISOString(),
        updatedAt: now().toISOString(),
      });
      if (!retry && state?.refreshJobId === id)
        tx.update(stateRef, { refreshJobId: null, trusted: false });
    });
  }
  async drain() {
    const { db, now } = this.service;
    const due = await db
      .collection('whatsappTemplateSyncJobs')
      .where('workPending', '==', true)
      .where('nextAttemptAt', '<=', now().toISOString())
      .orderBy('nextAttemptAt')
      .limit(25)
      .get();
    await Promise.all(due.docs.map((doc) => this.run(doc.id)));
  }
}
