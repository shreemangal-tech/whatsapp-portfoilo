import { randomUUID } from 'node:crypto';
import type { ConditionalTransaction } from '@clinic/firestore';
import {
  templateBindingSchema,
  templateFactSchema,
  type TemplateBlueprint,
} from './template-records.js';
import {
  templateError,
  nativeTemplateContentMatches,
} from './template-catalogue.service.js';
import type { TemplateSetupJob } from './template-setup-records.js';
import type { FirebaseTemplateSetupService } from './template-setup.service.js';

/** Caller must finish all other reads first. This may stage configuration writes;
 * it never modifies immutable provider facts or their approval status. */
export async function bindObservedSetup(
  tx: ConditionalTransaction,
  service: FirebaseTemplateSetupService,
  job: TemplateSetupJob,
  bp: TemplateBlueprint,
  snapshot: string,
  bindingId: string,
  sourceSetupId: string,
) {
  const bindingRef = service.db.doc(
    `clinics/${job.clinicId}/messageTemplates/${bindingId}`,
  );
  const [bindingDoc, factDoc] = await tx.getAll(
    bindingRef,
    service.catalogue.facts(job.clinicId, snapshot).doc(job.identity),
  );
  const binding = templateBindingSchema.parse(bindingDoc?.data()),
    fact = templateFactSchema.parse(factDoc?.data());
  if (
    binding.id !== bindingId ||
    binding.clinicId !== job.clinicId ||
    binding.identity !== job.identity ||
    binding.providerAppId !== job.providerAppId ||
    binding.wabaId !== job.wabaId ||
    binding.providerTemplateName !== job.input.name ||
    binding.languageCode !== job.input.languageCode ||
    fact.templateId !== binding.id ||
    fact.identity !== job.identity ||
    fact.name !== job.input.name ||
    fact.languageCode !== job.input.languageCode
  )
    throw templateError('WHATSAPP_TEMPLATE_SETUP_INCONSISTENT', 503);
  if (binding.blueprintId === job.optionId) return true;
  if (
    binding.blueprintId !== null ||
    binding.purpose !== 'UNASSIGNED' ||
    binding.parameterMappings.length !== 0 ||
    !nativeTemplateContentMatches(fact, bp)
  )
    return false;
  tx.update(bindingRef, {
    blueprintId: job.optionId,
    purpose: job.input.purpose,
    parameterMappings: job.input.parameterMappings,
    revision: randomUUID(),
    updatedAt: service.now().toISOString(),
  });
  service.audit(tx, job, 'WHATSAPP_TEMPLATE_SETUP_BOUND', {
    templateId: bindingId,
    snapshotId: snapshot,
    sourceSetupId,
  });
  return true;
}
