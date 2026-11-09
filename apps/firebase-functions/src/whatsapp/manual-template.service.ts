import type { ConditionalTransaction } from '@clinic/firestore';
import {
  conversationTemplateOptionSchema,
  providerTemplateApproval,
} from '@clinic/contracts';
import { whatsappConnectionReadiness } from '@clinic/whatsapp';
import {
  templateError,
  nativeTemplateContentMatches,
  type FirebaseTemplateCatalogueService,
} from './template-catalogue.service.js';
import {
  templateFactSchema,
  type TemplateBlueprint,
} from './template-records.js';
import { scopedMessageKey } from './message-records.js';
import {
  manualTemplateDescriptorSchema,
  type ManualTemplateDescriptor,
} from './outbound-records.js';

/** Internal selection; callers must authorize the clinic/conversation in the same transaction. */
export class FirebaseManualTemplateService {
  constructor(readonly catalogue: FirebaseTemplateCatalogueService) {}

  private async eligible(tx: ConditionalTransaction, cid: string, id?: string) {
    const data = await this.catalogue.read(tx, cid);
    const row = data.row;
    if (
      !this.catalogue.providerAvailable ||
      !data.trusted ||
      !row ||
      !data.state?.activeSnapshot ||
      row.providerReviewRequired ||
      row.operationId ||
      row.signupSessionId ||
      row.callbackAppId !== this.catalogue.appId ||
      whatsappConnectionReadiness(row).length
    )
      return [];
    const blueprints = await this.catalogue.directory(tx);
    const candidates = [];
    for (const { binding, fact, approvalStatus } of data.rows) {
      if (id !== undefined && binding.id !== id) continue;
      const bp = blueprints.find(
        (item) => item.id === binding.blueprintId && item.isActive,
      );
      if (
        !binding.isActive ||
        binding.purpose !== 'PATIENT_CONTACT' ||
        binding.parameterMappings.length !== 0 ||
        approvalStatus !== 'APPROVED' ||
        fact?.category?.toUpperCase() !== 'UTILITY' ||
        bp?.input.purpose !== 'PATIENT_CONTACT' ||
        bp.input.parameterMappings.length !== 0
      )
        continue;
      candidates.push({ binding, bp });
    }
    const fullFacts = new Map<
      string,
      ReturnType<typeof templateFactSchema.parse>
    >();
    const facts = this.catalogue.facts(cid, data.state.activeSnapshot);
    if (id !== undefined && candidates[0]) {
      const observed = templateFactSchema.parse(
        (await tx.get(facts.doc(candidates[0].binding.identity))).data(),
      );
      fullFacts.set(observed.identity, observed);
    } else {
      // Queries share the catalogue writer's clinic gate, avoiding one commit
      // precondition per configured option when listing a large directory.
      for (let offset = 0; offset < candidates.length; offset += 30) {
        const identities = candidates
          .slice(offset, offset + 30)
          .map((item) => item.binding.identity);
        const rows = await tx.gatedSnapshot(
          facts.where('identity', 'in', identities),
          this.catalogue.db.doc('clinics/' + cid),
        );
        for (const doc of rows.docs) {
          const observed = templateFactSchema.parse(doc.data());
          if (doc.id !== observed.identity)
            throw templateError(
              'WHATSAPP_TEMPLATE_CATALOGUE_INCONSISTENT',
              503,
            );
          fullFacts.set(observed.identity, observed);
        }
      }
    }
    const selected = [];
    for (const { binding, bp } of candidates) {
      const observed = fullFacts.get(binding.identity);
      if (observed?.templateId !== binding.id)
        throw templateError('WHATSAPP_TEMPLATE_CATALOGUE_INCONSISTENT', 503);
      if (
        providerTemplateApproval(observed.status) !== 'APPROVED' ||
        !nativeTemplateContentMatches(observed, bp)
      )
        continue;
      // Staff templates are fixed messages; even a footer must not need parameters.
      if (/\{\{|\}\}/u.test(JSON.stringify(observed.components))) continue;
      selected.push({
        descriptor: manualTemplateDescriptorSchema.parse({
          type: 'TEMPLATE',
          templateId: binding.id,
          bindingHash: scopedMessageKey(
            JSON.stringify({
              id: binding.id,
              providerAppId: binding.providerAppId,
              wabaId: binding.wabaId,
              identity: binding.identity,
              blueprintId: binding.blueprintId,
              purpose: binding.purpose,
              parameterMappings: binding.parameterMappings,
              isActive: binding.isActive,
            }),
          ),
          blueprintHash: this.blueprintHash(bp),
          identity: binding.identity,
          wabaId: binding.wabaId,
          templateName: binding.providerTemplateName,
          languageCode: binding.languageCode,
        }),
        option: conversationTemplateOptionSchema.parse({
          id: binding.id,
          name: binding.providerTemplateName,
          languageCode: binding.languageCode,
          preview: bp.input.bodyText,
        }),
      });
    }
    return selected.sort(
      (a, b) =>
        a.option.name.localeCompare(b.option.name) ||
        a.option.languageCode.localeCompare(b.option.languageCode) ||
        a.option.id.localeCompare(b.option.id),
    );
  }

  private blueprintHash(bp: TemplateBlueprint) {
    return scopedMessageKey(JSON.stringify(bp));
  }

  async list(tx: ConditionalTransaction, cid: string) {
    return (await this.eligible(tx, cid)).map((item) => item.option);
  }

  async select(
    tx: ConditionalTransaction,
    cid: string,
    id: string,
    captured?: ManualTemplateDescriptor,
  ) {
    const item = (await this.eligible(tx, cid, id)).find(
      (row) => row.descriptor.templateId === id,
    );
    if (!item) throw templateError('CONVERSATION_TEMPLATE_NOT_FOUND', 404);
    if (
      captured &&
      JSON.stringify(item.descriptor) !== JSON.stringify(captured)
    )
      throw templateError('OUTBOUND_TEMPLATE_CHANGED');
    return item.descriptor;
  }
}
