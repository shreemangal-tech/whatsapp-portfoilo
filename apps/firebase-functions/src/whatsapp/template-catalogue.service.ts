import { randomUUID } from 'node:crypto';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { z } from 'zod';
import {
  whatsappTemplateSyncSchema,
  providerTemplateEvidenceSchema,
  providerMessageOptionSchema,
  clinicMessageCapabilitiesSchema,
  providerTemplateApproval,
  linkedTemplateMatchesBlueprint,
  templateOptionReadiness,
  entitlementDenial,
} from '@clinic/contracts';
import { whatsappConnectionReadiness } from '@clinic/whatsapp';
import { BackendError } from '../errors.js';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { FirebaseEntitlementService } from '../billing/entitlement.service.js';
import type { FirebaseWhatsAppConnectionService } from './connection.service.js';
import {
  blueprintDirectorySchema,
  templateBindingSchema,
  templateFactSchema,
  templateCatalogueSchema,
  templateSyncJobSchema,
  templateIdentity,
  type TemplateBlueprint,
  type TemplateSyncJob,
} from './template-records.js';

export const templateError = (code: string, status = 409) =>
  new BackendError(
    status,
    code,
    'WhatsApp template setup cannot continue in the current state.',
  );
export const blueprintContent = (blueprint: TemplateBlueprint) => ({
  providerTemplateName: blueprint.input.name,
  languageCode: blueprint.input.languageCode,
  category: blueprint.input.category,
  bodyText: blueprint.input.bodyText,
  footerText: blueprint.input.footerText ?? null,
});
export const nativeTemplateContentMatches = (
  fact: z.infer<typeof templateFactSchema>,
  bp: TemplateBlueprint,
) =>
  fact.components.length === (bp.input.footerText === undefined ? 1 : 2) &&
  linkedTemplateMatchesBlueprint(
    {
      providerTemplateName: fact.name,
      languageCode: fact.languageCode,
      category: fact.category,
      components: fact.components,
    },
    blueprintContent(bp),
  );

export class FirebaseTemplateCatalogueService {
  private readonly entitlements: FirebaseEntitlementService;
  constructor(
    readonly db: Firestore,
    readonly access: FirebaseAccessService,
    readonly connections: FirebaseWhatsAppConnectionService,
    readonly appId: string | null,
    readonly providerAvailable: boolean,
    readonly now = () => new Date(),
  ) {
    this.entitlements = new FirebaseEntitlementService(db, () =>
      now().getTime(),
    );
  }
  stateRef(cid: string) {
    return this.db.doc(`clinics/${cid}/templateCatalogue/main`);
  }
  facts(cid: string, snapshot: string) {
    return this.db.collection(
      `clinics/${cid}/templateSnapshots/${snapshot}/templates`,
    );
  }

  async owner(tx: ConditionalTransaction, actor: FirebaseActor, cid: string) {
    await this.access.requirePlatformOwner(actor, tx);
    if (!z.uuid().safeParse(cid).success)
      throw templateError('CLINIC_NOT_FOUND', 404);
    const doc = await tx.get(this.db.doc('clinics/' + cid));
    if (!doc.exists || doc.data()?.deletedAt !== null)
      throw templateError('CLINIC_NOT_FOUND', 404);
  }
  async source(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    cid: string,
    job?: Pick<
      TemplateSyncJob,
      'connectionId' | 'connectionRevision' | 'wabaId' | 'providerAppId'
    >,
  ) {
    await this.owner(tx, actor, cid);
    await this.access.clinic(tx, actor, cid, ['WHATSAPP_MANAGE']);
    const row = await this.connections.load(tx, cid);
    if (!this.providerAvailable || !this.appId)
      throw templateError('WHATSAPP_PROVIDER_NOT_CONFIGURED', 503);
    if (
      row?.providerAppId !== this.appId ||
      row.callbackAppId !== this.appId ||
      row.operationId ||
      row.signupSessionId ||
      row.providerReviewRequired ||
      whatsappConnectionReadiness(row).length
    )
      throw templateError('WHATSAPP_CONNECTION_UNAVAILABLE');
    await this.connections.verifyClaims(tx, cid, row);
    if (
      job &&
      (row.id !== job.connectionId ||
        row.revision !== job.connectionRevision ||
        row.wabaId !== job.wabaId ||
        row.providerAppId !== job.providerAppId)
    )
      throw templateError('WHATSAPP_TEMPLATE_SOURCE_CHANGED');
    return {
      row: { ...row, providerAppId: this.appId },
      credentials: this.connections.decrypt(row),
    };
  }
  async queueRefresh(actor: FirebaseActor, cid: string, raw: unknown) {
    if (!z.strictObject({}).safeParse(raw === undefined ? {} : raw).success)
      throw templateError('INVALID_WHATSAPP_TEMPLATE_SETTINGS', 400);
    return conditionalTransaction(this.db, (tx) =>
      this.queueRefreshWithin(tx, actor, cid),
    );
  }
  async queueRefreshWithin(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    cid: string,
  ) {
    const id = randomUUID();
    const { row } = await this.source(tx, actor, cid);
    const stateDoc = await tx.get(this.stateRef(cid));
    const previous = stateDoc.exists
      ? templateCatalogueSchema.parse(stateDoc.data())
      : null;
    if (previous?.refreshJobId) {
      const job = templateSyncJobSchema.parse(
        (
          await tx.get(
            this.db.doc('whatsappTemplateSyncJobs/' + previous.refreshJobId),
          )
        ).data(),
      );
      if (job.clinicId !== cid || !job.workPending)
        throw templateError('WHATSAPP_TEMPLATE_CATALOGUE_INCONSISTENT', 503);
      return whatsappTemplateSyncSchema.parse(job);
    }
    const at = this.now().toISOString();
    const same =
      previous?.providerAppId === row.providerAppId &&
      previous.wabaId === row.wabaId;
    const job = templateSyncJobSchema.parse({
      id,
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
      status: 'PENDING',
      pages: 0,
      templateCount: 0,
      approvedCount: 0,
      attempts: 0,
      pageAttempts: 0,
      cursor: null,
      seenCursors: [],
      failureCode: null,
      workPending: true,
      nextAttemptAt: at,
      leaseId: null,
      leaseUntil: null,
      createdAt: at,
      updatedAt: at,
    });
    tx.create(this.db.doc('whatsappTemplateSyncJobs/' + id), job);
    tx.set(
      this.stateRef(cid),
      templateCatalogueSchema.parse({
        clinicId: cid,
        providerAppId: row.providerAppId,
        wabaId: row.wabaId,
        activeSnapshot: same ? previous.activeSnapshot : null,
        refreshJobId: id,
        trusted: false,
        count: same ? previous.count : 0,
        approvedCount: same ? previous.approvedCount : 0,
        synchronizedAt: same ? previous.synchronizedAt : null,
      }),
    );
    tx.update(this.db.doc('clinics/' + cid), {
      _templateFence: randomUUID(),
    });
    tx.create(this.db.doc(`clinics/${cid}/auditLogs/${randomUUID()}`), {
      clinicId: cid,
      actorType: 'USER',
      actorUserId: actor.user.id,
      action: 'WHATSAPP_TEMPLATE_REFRESH_QUEUED',
      entityType: 'WHATSAPP_TEMPLATE_CATALOG',
      entityId: cid,
      after: { operationId: id },
      createdAt: at,
    });
    return whatsappTemplateSyncSchema.parse(job);
  }

  async status(actor: FirebaseActor, cid: string, rawId: unknown) {
    const id = z.uuid().safeParse(rawId);
    if (!id.success)
      throw templateError('INVALID_WHATSAPP_TEMPLATE_SETTINGS', 400);
    return conditionalTransaction(this.db, async (tx) => {
      await this.owner(tx, actor, cid);
      const doc = await tx.get(
        this.db.doc('whatsappTemplateSyncJobs/' + id.data),
      );
      if (!doc.exists)
        throw templateError('WHATSAPP_TEMPLATE_OPERATION_NOT_FOUND', 404);
      const job = templateSyncJobSchema.parse(doc.data());
      if (job.id !== id.data || job.clinicId !== cid)
        throw templateError('WHATSAPP_TEMPLATE_OPERATION_NOT_FOUND', 404);
      return whatsappTemplateSyncSchema.parse(job);
    });
  }
  async directory(tx: ConditionalTransaction) {
    const doc = await tx.get(this.db.doc('referenceData/templateBlueprints'));
    return doc.exists ? blueprintDirectorySchema.parse(doc.data()).items : [];
  }
  async read(tx: ConditionalTransaction, cid: string) {
    const row = await this.connections.load(tx, cid),
      stateDoc = await tx.get(this.stateRef(cid));
    const state = stateDoc.exists
      ? templateCatalogueSchema.parse(stateDoc.data())
      : null;
    if (
      !row ||
      state?.clinicId !== cid ||
      state.providerAppId !== row.providerAppId ||
      state.providerAppId !== this.appId ||
      state.wabaId !== row.wabaId ||
      !state.activeSnapshot ||
      !state.trusted ||
      state.refreshJobId
    )
      return { row, state, rows: [], trusted: false };
    const gate = this.db.doc('clinics/' + cid);
    const bindings = await tx.gatedSnapshot(
      this.db
        .collection(`clinics/${cid}/messageTemplates`)
        .where('providerAppId', '==', state.providerAppId)
        .where('wabaId', '==', state.wabaId),
      gate,
    );
    const leanSchema = templateFactSchema.omit({ components: true });
    const facts = await tx.gatedSnapshot(
      this.facts(cid, state.activeSnapshot).select(
        'templateId',
        'identity',
        'name',
        'languageCode',
        'status',
        'category',
        'observedAt',
      ),
      gate,
    );
    const byIdentity = new Map(
      facts.docs.map((doc) => {
        const fact = leanSchema.parse(doc.data());
        if (doc.id !== fact.identity)
          throw templateError('WHATSAPP_TEMPLATE_CATALOGUE_INCONSISTENT', 503);
        return [fact.identity, fact] as const;
      }),
    );
    const rows = bindings.docs.map((doc) => {
      const binding = templateBindingSchema.parse(doc.data()),
        fact = byIdentity.get(binding.identity);
      if (
        binding.id !== doc.id ||
        binding.clinicId !== cid ||
        binding.providerAppId !== state.providerAppId ||
        binding.wabaId !== state.wabaId ||
        binding.identity !==
          templateIdentity(
            binding.providerAppId,
            binding.wabaId,
            binding.providerTemplateName,
            binding.languageCode,
          ) ||
        (fact &&
          (fact.templateId !== binding.id ||
            fact.name !== binding.providerTemplateName ||
            fact.languageCode !== binding.languageCode))
      )
        throw templateError('WHATSAPP_TEMPLATE_CATALOGUE_INCONSISTENT', 503);
      return {
        binding,
        fact,
        approvalStatus: fact
          ? providerTemplateApproval(fact.status)
          : ('DISABLED' as const),
      };
    });
    return { row, state, rows, trusted: true };
  }
  async evidence(actor: FirebaseActor, cid: string) {
    return conditionalTransaction(this.db, async (tx) => {
      await this.owner(tx, actor, cid);
      const data = await this.read(tx, cid);
      return this.evidenceFor(data);
    });
  }
  evidenceFor(
    data: Awaited<ReturnType<FirebaseTemplateCatalogueService['read']>>,
  ) {
    return data.rows
      .map(({ binding, fact, approvalStatus }) =>
        providerTemplateEvidenceSchema.parse({
          ...binding,
          approvalStatus,
          category: fact?.category ?? binding.lastCategory,
          updatedAt: data.state?.synchronizedAt ?? binding.updatedAt,
        }),
      )
      .sort(
        (a, b) =>
          a.providerTemplateName.localeCompare(b.providerTemplateName) ||
          a.languageCode.localeCompare(b.languageCode),
      );
  }
  async options(actor: FirebaseActor, cid: string) {
    return conditionalTransaction(this.db, async (tx) => {
      await this.owner(tx, actor, cid);
      return this.optionsWithin(tx, cid, await this.read(tx, cid));
    });
  }
  async optionsWithin(
    tx: ConditionalTransaction,
    cid: string,
    data: Awaited<ReturnType<FirebaseTemplateCatalogueService['read']>>,
  ) {
    const blueprints = await this.directory(tx);
    const output = [];
    for (const bp of blueprints
      .filter((item) => item.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))) {
      const exact = data.rows.find(
        (item) =>
          item.binding.blueprintId === bp.id &&
          item.binding.providerTemplateName === bp.input.name &&
          item.binding.languageCode === bp.input.languageCode,
      );
      let compatible = false;
      if (exact?.fact && data.state?.activeSnapshot)
        compatible = await this.compatible(
          tx,
          cid,
          data.state.activeSnapshot,
          exact.binding,
          bp,
        );
      const status = exact
        ? templateOptionReadiness(
            exact.approvalStatus,
            exact.binding.isActive,
            compatible,
          )
        : data.rows.some(
              (item) =>
                item.binding.purpose === bp.input.purpose &&
                item.binding.isActive,
            )
          ? 'OTHER_OPTION_ACTIVE'
          : 'NOT_SETUP';
      const labels: Record<string, string> = {
        PATIENT_NAME: 'Patient name',
        CLINIC_NAME: 'Clinic name',
        DOCTOR_NAME: 'Doctor name',
        APPOINTMENT_LOCAL_DATETIME: 'Appointment date and time',
        BOOKING_REFERENCE: 'Booking reference',
      };
      const preview = bp.input.parameterMappings.reduce(
        (text, source, i) =>
          text.replaceAll(
            `{{${String(i + 1)}}}`,
            `[${labels[source] ?? 'Appointment information'}]`,
          ),
        bp.input.bodyText,
      );
      output.push(
        providerMessageOptionSchema.parse({
          id: bp.id,
          title: bp.title,
          description: bp.description,
          languageCode: bp.input.languageCode,
          languageLabel: bp.languageLabel,
          purpose: bp.input.purpose,
          preview,
          status,
          configuredTemplateId: exact?.binding.id ?? null,
        }),
      );
    }
    return output;
  }
  async compatible(
    tx: ConditionalTransaction,
    cid: string,
    snapshot: string,
    binding: z.infer<typeof templateBindingSchema>,
    bp: TemplateBlueprint,
  ) {
    const facts = await tx.gatedSnapshot(
      this.facts(cid, snapshot)
        .where(FieldPath.documentId(), '==', binding.identity)
        .limit(1),
      this.db.doc('clinics/' + cid),
    );
    const factDoc = facts.docs[0];
    if (!factDoc) return false;
    const fact = templateFactSchema.parse(factDoc.data());
    return (
      binding.purpose === bp.input.purpose &&
      JSON.stringify(binding.parameterMappings) ===
        JSON.stringify(bp.input.parameterMappings) &&
      nativeTemplateContentMatches(fact, bp)
    );
  }
  async capabilities(actor: FirebaseActor, cid: string) {
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, cid, ['CLINIC_READ']);
      const data = await this.read(tx, cid),
        blueprints = await this.directory(tx);
      const plan = await this.entitlements.get(tx, cid);
      const ready = new Set<string>();
      if (
        this.providerAvailable &&
        data.trusted &&
        data.row &&
        data.state?.activeSnapshot &&
        !data.row.providerReviewRequired &&
        !data.row.operationId &&
        !data.row.signupSessionId &&
        data.row.callbackAppId === this.appId &&
        !whatsappConnectionReadiness(data.row).length &&
        !entitlementDenial(plan, ['whatsapp'], this.now().getTime())
      ) {
        for (const { binding, fact, approvalStatus } of data.rows) {
          const bp = blueprints.find(
            (item) => item.id === binding.blueprintId && item.isActive,
          );
          if (
            binding.isActive &&
            approvalStatus === 'APPROVED' &&
            fact?.category?.toUpperCase() === 'UTILITY' &&
            bp &&
            (await this.compatible(
              tx,
              cid,
              data.state.activeSnapshot,
              binding,
              bp,
            ))
          )
            ready.add(binding.purpose);
        }
      }
      return clinicMessageCapabilitiesSchema.parse({
        appointmentConfirmationReady: ready.has('APPOINTMENT_CONFIRMATION'),
        reminderReady: ready.has('APPOINTMENT_REMINDER'),
        staffFollowUpReady: ready.has('PATIENT_CONTACT'),
      });
    });
  }
}
