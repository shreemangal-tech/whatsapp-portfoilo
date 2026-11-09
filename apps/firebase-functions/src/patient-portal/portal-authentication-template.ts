import type { ConditionalTransaction } from '@clinic/firestore';
import { providerTemplateApproval } from '@clinic/contracts';
import { whatsappConnectionReadiness } from '@clinic/whatsapp';
import { portalError } from './portal-records.js';
import type { PortalVerificationConfig } from './verification-records.js';
import type { FirebaseTemplateCatalogueService } from '../whatsapp/template-catalogue.service.js';
import { templateFactSchema } from '../whatsapp/template-records.js';
import { scopedMessageKey } from '../whatsapp/message-records.js';
import { portalAuthenticationDescriptorSchema } from '../whatsapp/outbound-records.js';
import type { z } from 'zod';

export class FirebasePortalAuthenticationTemplate {
  constructor(
    readonly catalogue: FirebaseTemplateCatalogueService,
    readonly config: PortalVerificationConfig,
  ) {}
  async select(
    tx: ConditionalTransaction,
    cid: string,
    challengeId: string,
    captured?: z.infer<typeof portalAuthenticationDescriptorSchema>,
  ) {
    const data = await this.catalogue.read(tx, cid),
      row = data.row;
    if (
      !this.catalogue.providerAvailable ||
      !this.catalogue.appId ||
      !data.trusted ||
      !row ||
      !data.state?.activeSnapshot ||
      row.providerReviewRequired ||
      row.operationId ||
      row.signupSessionId ||
      row.callbackAppId !== this.catalogue.appId ||
      whatsappConnectionReadiness(row).length
    )
      throw portalError('PORTAL_VERIFICATION_UNAVAILABLE', 503);
    await this.catalogue.connections.verifyClaims(tx, cid, row);
    const chosen = data.rows.find(
      (item) =>
        item.binding.providerTemplateName === this.config.templateName &&
        item.binding.languageCode === this.config.languageCode,
    );
    if (
      !chosen ||
      !chosen.binding.isActive ||
      chosen.approvalStatus !== 'APPROVED' ||
      chosen.fact?.category?.toUpperCase() !== 'AUTHENTICATION'
    )
      throw portalError('PORTAL_VERIFICATION_UNAVAILABLE', 503);
    const binding = chosen.binding;
    const fact = templateFactSchema.parse(
      (
        await tx.get(
          this.catalogue
            .facts(cid, data.state.activeSnapshot)
            .doc(binding.identity),
        )
      ).data(),
    );
    if (
      fact.templateId !== binding.id ||
      fact.identity !== binding.identity ||
      providerTemplateApproval(fact.status) !== 'APPROVED' ||
      fact.category?.toUpperCase() !== 'AUTHENTICATION' ||
      fact.name !== this.config.templateName ||
      fact.languageCode !== this.config.languageCode
    )
      throw portalError('PORTAL_VERIFICATION_UNAVAILABLE', 503);
    const descriptor = portalAuthenticationDescriptorSchema.parse({
      type: 'AUTHENTICATION_TEMPLATE',
      challengeId,
      templateId: binding.id,
      templateName: binding.providerTemplateName,
      languageCode: binding.languageCode,
      bindingHash: scopedMessageKey(
        JSON.stringify({
          id: binding.id,
          providerAppId: binding.providerAppId,
          wabaId: binding.wabaId,
          identity: binding.identity,
          isActive: binding.isActive,
          purpose: binding.purpose,
          parameterMappings: binding.parameterMappings,
          blueprintId: binding.blueprintId,
        }),
      ),
      factHash: scopedMessageKey(
        JSON.stringify({
          name: fact.name,
          languageCode: fact.languageCode,
          category: fact.category,
          components: fact.components,
        }),
      ),
    });
    if (
      captured &&
      JSON.stringify(descriptor) !==
        JSON.stringify(portalAuthenticationDescriptorSchema.parse(captured))
    )
      throw portalError('PORTAL_VERIFICATION_UNAVAILABLE', 503);
    return {
      connection: row,
      credentials: this.catalogue.connections.decrypt(row),
      descriptor,
    };
  }
}
