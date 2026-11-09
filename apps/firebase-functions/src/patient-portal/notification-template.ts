import type { ConditionalTransaction } from '@clinic/firestore';
import {
  confirmationTemplateMappings,
  reminderTemplateMappings,
} from '@clinic/contracts';
import { whatsappConnectionReadiness } from '@clinic/whatsapp';
import type { FirebaseTemplateCatalogueService } from '../whatsapp/template-catalogue.service.js';
import { templateFactSchema } from '../whatsapp/template-records.js';
import { scopedMessageKey } from '../whatsapp/message-records.js';
import {
  notificationDescriptorSchema,
  type NotificationDescriptor,
} from '../whatsapp/outbound-records.js';
import { portalError } from './portal-records.js';

export class FirebaseNotificationTemplate {
  constructor(readonly catalogue: FirebaseTemplateCatalogueService) {}
  async connection(tx: ConditionalTransaction, cid: string) {
    const row = await this.catalogue.connections.load(tx, cid);
    if (
      !row ||
      !this.catalogue.providerAvailable ||
      !this.catalogue.appId ||
      row.providerAppId !== this.catalogue.appId ||
      row.operationId ||
      row.signupSessionId ||
      row.providerReviewRequired ||
      row.callbackAppId !== this.catalogue.appId ||
      whatsappConnectionReadiness(row).length
    )
      throw portalError('WHATSAPP_CONNECTION_UNAVAILABLE', 503);
    await this.catalogue.connections.verifyClaims(tx, cid, row);
    let credentials: ReturnType<typeof this.catalogue.connections.decrypt>;
    try {
      credentials = this.catalogue.connections.decrypt(row);
    } catch {
      throw portalError('WHATSAPP_CONNECTION_UNAVAILABLE', 503);
    }
    return {
      connection: row,
      credentials,
    };
  }
  async select(
    tx: ConditionalTransaction,
    cid: string,
    notificationId: string,
    captured?: NotificationDescriptor,
    purpose:
      | 'APPOINTMENT_CONFIRMATION'
      | 'APPOINTMENT_REMINDER' = 'APPOINTMENT_CONFIRMATION',
  ) {
    const current = await this.connection(tx, cid);
    const data = await this.catalogue.read(tx, cid);
    if (!data.trusted || !data.state?.activeSnapshot)
      throw portalError(purpose + '_TEMPLATE_UNAVAILABLE', 503);
    const directory = await this.catalogue.directory(tx);
    const candidates = data.rows
      .filter(
        (item) =>
          item.binding.isActive &&
          item.binding.purpose === purpose &&
          item.approvalStatus === 'APPROVED' &&
          (!captured || item.binding.id === captured.template?.templateId),
      )
      .sort(
        (a, b) =>
          b.binding.updatedAt.localeCompare(a.binding.updatedAt) ||
          a.binding.id.localeCompare(b.binding.id),
      );
    const facts = new Map<
      string,
      ReturnType<typeof templateFactSchema.parse>
    >();
    for (let offset = 0; offset < candidates.length; offset += 30) {
      const rows = await tx.gatedSnapshot(
        this.catalogue.facts(cid, data.state.activeSnapshot).where(
          'identity',
          'in',
          candidates
            .slice(offset, offset + 30)
            .map((item) => item.binding.identity),
        ),
        this.catalogue.db.doc('clinics/' + cid),
      );
      for (const doc of rows.docs) {
        const fact = templateFactSchema.parse(doc.data());
        if (fact.identity !== doc.id)
          throw portalError('WHATSAPP_TEMPLATE_CATALOGUE_INCONSISTENT', 503);
        facts.set(doc.id, fact);
      }
    }
    for (const { binding, approvalStatus } of candidates) {
      const fact = facts.get(binding.identity),
        bp = directory.find((item) => item.id === binding.blueprintId);
      if (
        fact?.templateId !== binding.id ||
        fact.name !== binding.providerTemplateName ||
        fact.languageCode !== binding.languageCode ||
        (binding.blueprintId !== null && !bp)
      )
        continue;
      const mappings = (
        purpose === 'APPOINTMENT_REMINDER'
          ? reminderTemplateMappings
          : confirmationTemplateMappings
      )({
        provider: binding.provider,
        purpose: binding.purpose,
        isActive: binding.isActive,
        approvalStatus:
          fact.status.toUpperCase() === 'APPROVED' ? approvalStatus : 'UNKNOWN',
        category: fact.category,
        componentsJson: fact.components,
        providerTemplateName: binding.providerTemplateName,
        languageCode: binding.languageCode,
        parameterMappingJson: binding.parameterMappings,
        blueprint: bp
          ? {
              ...bp.input,
              providerTemplateName: bp.input.name,
              footerText: bp.input.footerText ?? null,
              isActive: bp.isActive,
              parameterMappingJson: bp.input.parameterMappings,
            }
          : null,
      });
      if (!mappings) continue;
      const descriptor = notificationDescriptorSchema.parse({
        type: 'APPOINTMENT_NOTIFICATION',
        notificationId,
        deliveryMode: 'TEMPLATE',
        template: {
          templateId: binding.id,
          templateName: binding.providerTemplateName,
          languageCode: binding.languageCode,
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
          factHash: scopedMessageKey(
            JSON.stringify([
              fact.name,
              fact.languageCode,
              fact.category,
              fact.components,
            ]),
          ),
          blueprintHash: scopedMessageKey(JSON.stringify(bp ?? null)),
          parameterMappings: mappings,
        },
      });
      if (captured && JSON.stringify(descriptor) !== JSON.stringify(captured))
        throw portalError('OUTBOUND_TEMPLATE_CHANGED', 409);
      return { ...current, descriptor };
    }
    throw portalError(purpose + '_TEMPLATE_UNAVAILABLE', 503);
  }
}
