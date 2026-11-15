import { Inject, Injectable } from '@nestjs/common';

import {
  businessInquiryFollowUpPreview,
  businessInquiryFollowUpPurpose,
  businessTemplatePurposeSchema,
  businessMeetingTemplateMappings,
  businessMeetingTemplatePurposeSchema,
  templateParameterSourceSchema,
  providerTemplateApproval,
  templateOptionReadiness,
  linkedTemplateMatchesBlueprint,
  providerTemplateMatchesBlueprint,
  createMessageTemplateSchema,
  clinicMessageCapabilitiesSchema,
  messageTemplateSchema,
  providerMessageOptionSchema,
  templateSyncResultSchema,
  updateMessageTemplateSchema,
  type CreateMessageTemplate,
  type ClinicMessageCapabilities,
  type MessageTemplate,
  type ProviderMessageOption,
  type TemplateSyncResult,
  type UpdateMessageTemplate,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { AuditService } from '../../audit/audit.service.js';
import { DatabaseService } from '../../database/database.service.js';
import { currentRequestId } from '../../common/request-context.js';
import { CredentialCipher } from '../credentials/credential-cipher.js';
import { META_PROVIDER_NAME } from '../meta/meta.constants.js';
import {
  MESSAGING_PROVIDER,
  type MessagingProvider,
  MessagingProviderError,
  type ProviderTemplate,
} from '../provider/messaging-provider.js';
import {
  invalidTemplateSettings,
  messageOptionNotFound,
  messageOptionPurposeAlreadySetup,
  templateCreateUnavailable,
  templateNotFound,
  templateSyncUnavailable,
} from './template.errors.js';
import { isReadyConfirmationTemplate } from './appointment-confirmation-template.js';

export function isBusinessTemplateCandidate(template: {
  category: string | null;
  provider: string;
  purpose: string;
}): boolean {
  return (
    template.provider === META_PROVIDER_NAME &&
    template.category === 'UTILITY' &&
    (template.purpose === 'UNASSIGNED' ||
      businessTemplatePurposeSchema.safeParse(template.purpose).success)
  );
}

@Injectable()
export class MessageTemplateService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
    private readonly cipher: CredentialCipher,
    @Inject(MESSAGING_PROVIDER) private readonly provider: MessagingProvider,
  ) {}

  async list(clinicId: string): Promise<MessageTemplate[]> {
    const templates = await this.database.client.messageTemplate.findMany({
      orderBy: [
        { purpose: 'asc' },
        { providerTemplateName: 'asc' },
        { languageCode: 'asc' },
      ],
      where: { clinicId },
    });
    return templates.map((template) => this.serialize(template));
  }

  async capabilities(clinicId: string): Promise<ClinicMessageCapabilities> {
    const templates = await this.database.client.messageTemplate.findMany({
      include: { blueprint: true },
      where: {
        approvalStatus: 'APPROVED',
        category: { equals: 'UTILITY', mode: 'insensitive' },
        clinicId,
        isActive: true,
        provider: META_PROVIDER_NAME,
        purpose: {
          in: [
            'APPOINTMENT_CONFIRMATION',
            'APPOINTMENT_REMINDER',
            'PATIENT_CONTACT',
          ],
        },
      },
    });
    return clinicMessageCapabilitiesSchema.parse({
      appointmentConfirmationReady: templates.some(
        (template) =>
          template.purpose === 'APPOINTMENT_CONFIRMATION' &&
          isReadyConfirmationTemplate(template),
      ),
      reminderReady: templates.some(
        ({ purpose }) => purpose === 'APPOINTMENT_REMINDER',
      ),
      staffFollowUpReady: templates.some(
        ({ purpose }) => purpose === 'PATIENT_CONTACT',
      ),
    });
  }

  async options(clinicId: string): Promise<ProviderMessageOption[]> {
    const [blueprints, templates] = await Promise.all([
      this.database.client.messageTemplateBlueprint.findMany({
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        where: { isActive: true },
      }),
      this.database.client.messageTemplate.findMany({
        select: {
          approvalStatus: true,
          blueprintId: true,
          category: true,
          componentsJson: true,
          id: true,
          isActive: true,
          languageCode: true,
          providerTemplateName: true,
          purpose: true,
        },
        where: {
          clinicId,
          purpose: {
            in: [
              'APPOINTMENT_CONFIRMATION',
              'APPOINTMENT_REMINDER',
              'PATIENT_CONTACT',
            ],
          },
        },
      }),
    ]);
    return blueprints.map((blueprint) => {
      const exact = templates.find(
        ({ blueprintId }) => blueprintId === blueprint.id,
      );
      const anotherPurposeOption = templates.some(
        (template) =>
          template.blueprintId !== blueprint.id &&
          template.isActive &&
          template.purpose === blueprint.purpose,
      );
      return this.serializeOption(
        blueprint,
        exact === undefined
          ? anotherPurposeOption
            ? 'OTHER_OPTION_ACTIVE'
            : 'NOT_SETUP'
          : this.optionStatus(
              exact.approvalStatus,
              exact.isActive,
              this.linkedTemplateIsCompatible(exact, blueprint),
            ),
        exact?.id ?? null,
      );
    });
  }

  async setupOption(
    clinicId: string,
    blueprintId: string,
    actorUserId: string,
  ): Promise<ProviderMessageOption> {
    const blueprint =
      await this.database.client.messageTemplateBlueprint.findFirst({
        where: { id: blueprintId, isActive: true },
      });
    if (blueprint === null) throw messageOptionNotFound();

    // Reconcile Meta before creating so retries or manual provider changes cannot
    // produce duplicate template-name submissions.
    await this.sync(clinicId, actorUserId);

    const existing = await this.database.client.messageTemplate.findFirst({
      where: { blueprintId, clinicId },
    });
    if (existing !== null) {
      return this.serializeOption(
        blueprint,
        this.optionStatus(
          existing.approvalStatus,
          existing.isActive,
          this.linkedTemplateIsCompatible(existing, blueprint),
        ),
        existing.id,
      );
    }
    const nameConflict = await this.database.client.messageTemplate.findFirst({
      select: { id: true },
      where: {
        clinicId,
        languageCode: blueprint.languageCode,
        provider: META_PROVIDER_NAME,
        providerTemplateName: blueprint.providerTemplateName,
      },
    });
    if (nameConflict !== null) {
      throw templateCreateUnavailable('WHATSAPP_TEMPLATE_NAME_CONFLICT');
    }

    const purposeAlreadySetup =
      await this.database.client.messageTemplate.findFirst({
        select: { id: true },
        where: {
          clinicId,
          isActive: true,
          purpose: blueprint.purpose,
        },
      });
    if (purposeAlreadySetup !== null) {
      throw messageOptionPurposeAlreadySetup();
    }
    const input = createMessageTemplateSchema.parse({
      bodyText: blueprint.bodyText,
      category: blueprint.category,
      exampleValues: this.stringArray(blueprint.exampleValuesJson),
      ...(blueprint.footerText === null
        ? {}
        : { footerText: blueprint.footerText }),
      languageCode: blueprint.languageCode,
      name: blueprint.providerTemplateName,
      parameterMappings: this.parseParameterMappings(
        blueprint.parameterMappingJson,
      ),
      purpose: blueprint.purpose,
    });
    const created = await this.create(
      clinicId,
      actorUserId,
      input,
      blueprint.id,
    );
    return this.serializeOption(
      blueprint,
      this.optionStatus(created.approvalStatus, created.isActive),
      created.id,
    );
  }

  async create(
    clinicId: string,
    actorUserId: string,
    rawInput: CreateMessageTemplate,
    blueprintId?: string,
  ): Promise<MessageTemplate> {
    const parsed = createMessageTemplateSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw invalidTemplateSettings(
        parsed.error.issues.map((issue) => ({
          code: issue.code,
          message: issue.message,
          path: issue.path.map(String),
        })),
      );
    }
    const connection = await this.database.client.whatsAppConnection.findFirst({
      where: {
        clinicId,
        connectionStatus: 'CONNECTED',
        provider: META_PROVIDER_NAME,
      },
    });
    if (connection === null) {
      throw templateCreateUnavailable('WHATSAPP_CONNECTION_UNAVAILABLE');
    }
    const existing = await this.database.client.messageTemplate.findFirst({
      where: {
        clinicId,
        languageCode: parsed.data.languageCode,
        provider: META_PROVIDER_NAME,
        providerTemplateName: parsed.data.name,
      },
    });
    if (existing !== null) {
      throw templateCreateUnavailable('WHATSAPP_TEMPLATE_ALREADY_EXISTS');
    }
    let accessToken: string;
    try {
      accessToken = this.cipher.decrypt(
        connection.accessTokenCiphertext,
        connection.tokenKeyVersion,
      );
    } catch {
      throw templateCreateUnavailable('WHATSAPP_CREDENTIAL_UNAVAILABLE');
    }
    let providerTemplate: ProviderTemplate;
    try {
      providerTemplate = await this.provider.createTemplate({
        accessToken,
        bodyText: parsed.data.bodyText,
        businessAccountId: connection.wabaId,
        category: parsed.data.category,
        exampleValues: parsed.data.exampleValues,
        ...(parsed.data.footerText === undefined
          ? {}
          : { footerText: parsed.data.footerText }),
        languageCode: parsed.data.languageCode,
        name: parsed.data.name,
      });
    } catch (error: unknown) {
      if (error instanceof MessagingProviderError) {
        const providerMessage = error.details.providerMessage;
        const normalizedProviderMessage = providerMessage?.toLowerCase();
        const code = error.retryable
          ? 'WHATSAPP_PROVIDER_TEMPORARILY_UNAVAILABLE'
          : error.code === 'PROVIDER_AUTHENTICATION_FAILED'
            ? 'WHATSAPP_CREDENTIAL_UNAVAILABLE'
            : normalizedProviderMessage?.includes('already exist') === true
              ? 'WHATSAPP_TEMPLATE_ALREADY_EXISTS'
              : 'WHATSAPP_TEMPLATE_CREATE_REJECTED';
        throw templateCreateUnavailable(code, {
          ...(error.details.providerCode === undefined
            ? {}
            : { providerCode: error.details.providerCode }),
          ...(providerMessage === undefined ? {} : { providerMessage }),
          ...(error.details.providerRequestId === undefined
            ? {}
            : { providerRequestId: error.details.providerRequestId }),
          ...(error.details.providerSubcode === undefined
            ? {}
            : { providerSubcode: error.details.providerSubcode }),
          ...(error.details.providerTraceId === undefined
            ? {}
            : { providerTraceId: error.details.providerTraceId }),
          ...(error.details.providerType === undefined
            ? {}
            : { providerType: error.details.providerType }),
          ...(error.details.providerUserMessage === undefined
            ? {}
            : { providerUserMessage: error.details.providerUserMessage }),
          ...(error.details.providerUserTitle === undefined
            ? {}
            : { providerUserTitle: error.details.providerUserTitle }),
        });
      }
      throw templateCreateUnavailable(
        'WHATSAPP_PROVIDER_TEMPORARILY_UNAVAILABLE',
      );
    }
    return this.database.client.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
      const created = await transaction.messageTemplate.create({
        data: {
          approvalStatus: this.approvalStatus(providerTemplate.status),
          ...(blueprintId === undefined ? {} : { blueprintId }),
          category: providerTemplate.category ?? parsed.data.category,
          clinicId,
          componentsJson: providerTemplate.components as Prisma.InputJsonArray,
          isActive: true,
          languageCode: providerTemplate.languageCode,
          parameterMappingJson: parsed.data.parameterMappings,
          provider: META_PROVIDER_NAME,
          providerTemplateName: providerTemplate.name,
          purpose: parsed.data.purpose,
        },
      });
      const result = this.serialize(created);
      await this.audit.record(transaction, {
        action: 'WHATSAPP_TEMPLATE_CREATED',
        actorUserId,
        after: this.snapshot(result),
        before: {},
        clinicId,
        entityId: created.id,
        entityType: 'WHATSAPP_TEMPLATE',
        requestId: currentRequestId(),
      });
      return result;
    });
  }

  async sync(
    clinicId: string,
    actorUserId: string,
    businessOnly = false,
  ): Promise<TemplateSyncResult> {
    const connection = await this.database.client.whatsAppConnection.findFirst({
      where: {
        clinicId,
        connectionStatus: 'CONNECTED',
        provider: META_PROVIDER_NAME,
      },
    });
    if (connection === null) {
      throw templateSyncUnavailable('WHATSAPP_CONNECTION_UNAVAILABLE');
    }
    let accessToken: string;
    try {
      accessToken = this.cipher.decrypt(
        connection.accessTokenCiphertext,
        connection.tokenKeyVersion,
      );
    } catch {
      throw templateSyncUnavailable('WHATSAPP_CREDENTIAL_UNAVAILABLE');
    }
    let providerTemplates: ProviderTemplate[];
    try {
      providerTemplates = await this.provider.listTemplates({
        accessToken,
        businessAccountId: connection.wabaId,
      });
    } catch (error: unknown) {
      if (error instanceof MessagingProviderError) {
        if (error.code === 'PROVIDER_AUTHENTICATION_FAILED') {
          await this.database.client.whatsAppConnection.updateMany({
            data: {
              connectionStatus: 'ERROR',
              credentialsStatus: 'INVALID',
              lastErrorAt: new Date(),
              lastErrorCode: error.code,
            },
            where: {
              connectionStatus: { not: 'DISABLED' },
              id: connection.id,
            },
          });
          throw templateSyncUnavailable('WHATSAPP_CREDENTIAL_UNAVAILABLE');
        }
        if (error.retryable) {
          throw templateSyncUnavailable(
            'WHATSAPP_PROVIDER_TEMPORARILY_UNAVAILABLE',
          );
        }
      }
      throw templateSyncUnavailable('WHATSAPP_TEMPLATE_SYNC_REJECTED');
    }
    this.assertUniqueProviderTemplates(providerTemplates);
    const blueprints =
      await this.database.client.messageTemplateBlueprint.findMany({
        select: {
          bodyText: true,
          category: true,
          footerText: true,
          id: true,
          languageCode: true,
          parameterMappingJson: true,
          providerTemplateName: true,
          purpose: true,
        },
        where: { isActive: true },
      });
    const synchronizedAt = new Date();
    return this.database.client.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
      const current = await transaction.whatsAppConnection.updateMany({
        data: {
          credentialsStatus: 'VALIDATED',
          credentialsValidatedAt: synchronizedAt,
          lastErrorAt: null,
          lastErrorCode: null,
        },
        where: {
          clinicId,
          connectionStatus: 'CONNECTED',
          id: connection.id,
          wabaId: connection.wabaId,
          accessTokenCiphertext: connection.accessTokenCiphertext,
        },
      });
      if (current.count !== 1)
        throw templateSyncUnavailable('WHATSAPP_CONNECTION_UNAVAILABLE');
      const before = await transaction.messageTemplate.findMany({
        where: { clinicId, provider: META_PROVIDER_NAME },
      });
      const providerIdentities = new Set(
        providerTemplates.map(
          (template) => `${template.name}\0${template.languageCode}`,
        ),
      );
      const disabled = before.filter(
        (template) =>
          template.approvalStatus !== 'DISABLED' &&
          !providerIdentities.has(
            `${template.providerTemplateName}\0${template.languageCode}`,
          ),
      ).length;
      await transaction.messageTemplate.updateMany({
        data: { approvalStatus: 'DISABLED' },
        where: {
          approvalStatus: { not: 'DISABLED' },
          clinicId,
          provider: META_PROVIDER_NAME,
        },
      });
      for (const template of providerTemplates) {
        const previous = before.find(
          (candidate) =>
            candidate.providerTemplateName === template.name &&
            candidate.languageCode === template.languageCode,
        );
        // Provider identity is authoritative for an existing row. A routine
        // status refresh must not detach a workflow merely because Meta adds or
        // normalizes component representation. Strict matching is only used to
        // adopt templates that have never been assigned to a blueprint.
        const blueprint =
          !businessOnly && previous?.blueprintId == null
            ? blueprints.find((candidate) =>
                this.providerTemplateMatchesBlueprint(template, candidate),
              )
            : undefined;
        const blueprintMappings =
          blueprint === undefined
            ? []
            : this.parseParameterMappings(blueprint.parameterMappingJson);
        const blueprintUpdate =
          previous?.blueprintId != null
            ? {}
            : blueprint !== undefined
              ? {
                  blueprintId: blueprint.id,
                  parameterMappingJson: blueprintMappings,
                  purpose: blueprint.purpose,
                }
              : {};
        await transaction.messageTemplate.upsert({
          create: {
            approvalStatus: this.approvalStatus(template.status),
            ...(blueprint === undefined ? {} : { blueprintId: blueprint.id }),
            category: template.category ?? null,
            clinicId,
            componentsJson: template.components as Prisma.InputJsonArray,
            isActive: true,
            languageCode: template.languageCode,
            parameterMappingJson: blueprintMappings,
            provider: META_PROVIDER_NAME,
            providerTemplateName: template.name,
            purpose: blueprint?.purpose ?? 'UNASSIGNED',
          },
          update: {
            approvalStatus: this.approvalStatus(template.status),
            ...blueprintUpdate,
            category: template.category ?? null,
            componentsJson: template.components as Prisma.InputJsonArray,
          },
          where: {
            clinicId_provider_providerTemplateName_languageCode: {
              clinicId,
              languageCode: template.languageCode,
              provider: META_PROVIDER_NAME,
              providerTemplateName: template.name,
            },
          },
        });
      }
      const after = await transaction.messageTemplate.findMany({
        orderBy: [
          { purpose: 'asc' },
          { providerTemplateName: 'asc' },
          { languageCode: 'asc' },
        ],
        where: { clinicId },
      });
      await this.audit.record(transaction, {
        action: 'WHATSAPP_TEMPLATES_SYNCED',
        actorUserId,
        after: { templateCount: after.length },
        before: { templateCount: before.length },
        clinicId,
        entityId: clinicId,
        entityType: 'WHATSAPP_TEMPLATE_CATALOG',
        requestId: currentRequestId(),
      });
      return templateSyncResultSchema.parse({
        disabled,
        synchronizedAt: synchronizedAt.toISOString(),
        templates: after.map((template) => this.serialize(template)),
        upserted: providerTemplates.length,
      });
    });
  }

  async update(
    clinicId: string,
    templateId: string,
    actorUserId: string,
    rawInput: UpdateMessageTemplate,
    businessOnly = false,
  ): Promise<MessageTemplate> {
    const parsed = updateMessageTemplateSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw invalidTemplateSettings(
        parsed.error.issues.map((issue) => ({
          code: issue.code,
          message: issue.message,
          path: issue.path.map(String),
        })),
      );
    }
    return this.database.client.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
      const before = await transaction.messageTemplate.findFirst({
        where: { clinicId, id: templateId },
      });
      if (before === null) throw templateNotFound();
      if (
        businessOnly &&
        (!isBusinessTemplateCandidate(before) ||
          before.approvalStatus !== 'APPROVED' ||
          !businessTemplatePurposeSchema.safeParse(parsed.data.purpose).success)
      ) {
        throw invalidTemplateSettings();
      }
      const effectiveMappings =
        parsed.data.parameterMappings ??
        this.parseParameterMappings(before.parameterMappingJson);
      const effectivePurpose = parsed.data.purpose ?? before.purpose;
      if (
        parsed.data.parameterMappings !== undefined ||
        parsed.data.purpose !== undefined
      ) {
        this.assertWorkflowAssignment(
          before.componentsJson,
          effectiveMappings,
          effectivePurpose,
        );
      }
      const data: Prisma.MessageTemplateUpdateInput = {};
      if (parsed.data.isActive !== undefined) {
        data.isActive = parsed.data.isActive;
      }
      if (parsed.data.purpose !== undefined) {
        data.purpose = parsed.data.purpose;
      }
      if (parsed.data.parameterMappings !== undefined) {
        data.parameterMappingJson = parsed.data.parameterMappings;
      }
      const updated = await transaction.messageTemplate.update({
        data,
        where: { id: before.id },
      });
      const result = this.serialize(updated);
      await this.audit.record(transaction, {
        action: 'WHATSAPP_TEMPLATE_SETTINGS_UPDATED',
        actorUserId,
        after: this.snapshot(result),
        before: this.snapshot(this.serialize(before)),
        clinicId,
        entityId: before.id,
        entityType: 'WHATSAPP_TEMPLATE',
        requestId: currentRequestId(),
      });
      return result;
    });
  }

  private approvalStatus(
    status: string,
  ): 'APPROVED' | 'DISABLED' | 'PAUSED' | 'PENDING' | 'REJECTED' | 'UNKNOWN' {
    return providerTemplateApproval(status);
  }

  private optionStatus(
    approvalStatus: string,
    isActive: boolean,
    compatible = true,
  ): 'NEEDS_ATTENTION' | 'READY' | 'WAITING_FOR_META' {
    return templateOptionReadiness(approvalStatus, isActive, compatible);
  }

  private serializeOption(
    blueprint: {
      bodyText: string;
      description: string;
      id: string;
      languageCode: string;
      languageLabel: string;
      parameterMappingJson: Prisma.JsonValue;
      purpose: string;
      title: string;
    },
    status:
      | 'NEEDS_ATTENTION'
      | 'NOT_SETUP'
      | 'OTHER_OPTION_ACTIVE'
      | 'READY'
      | 'WAITING_FOR_META',
    configuredTemplateId: string | null = null,
  ): ProviderMessageOption {
    const mappings = this.parseParameterMappings(
      blueprint.parameterMappingJson,
    );
    const labels: Record<string, string> = {
      APPOINTMENT_LOCAL_DATETIME: 'Appointment date and time',
      BOOKING_REFERENCE: 'Booking reference',
      CLINIC_NAME: 'Clinic name',
      DOCTOR_NAME: 'Doctor name',
      PATIENT_NAME: 'Patient name',
    };
    const preview = mappings.reduce(
      (message, source, index) =>
        message.replaceAll(
          `{{${String(index + 1)}}}`,
          `[${labels[source] ?? 'Appointment information'}]`,
        ),
      blueprint.bodyText,
    );
    return providerMessageOptionSchema.parse({
      configuredTemplateId,
      description: blueprint.description,
      id: blueprint.id,
      languageCode: blueprint.languageCode,
      languageLabel: blueprint.languageLabel,
      preview,
      purpose: blueprint.purpose,
      status,
      title: blueprint.title,
    });
  }

  private linkedTemplateIsCompatible(
    template: {
      category: string | null;
      componentsJson: Prisma.JsonValue;
      languageCode: string;
      providerTemplateName: string;
    },
    blueprint: {
      bodyText: string;
      category: string;
      footerText: string | null;
      languageCode: string;
      providerTemplateName: string;
    },
  ): boolean {
    return (
      Array.isArray(template.componentsJson) &&
      linkedTemplateMatchesBlueprint(
        { ...template, components: template.componentsJson },
        blueprint,
      )
    );
  }

  private stringArray(value: Prisma.JsonValue): string[] {
    if (!Array.isArray(value)) throw invalidTemplateSettings();
    const result: string[] = [];
    for (const item of value) {
      if (typeof item !== 'string') throw invalidTemplateSettings();
      result.push(item);
    }
    return result;
  }

  private providerTemplateMatchesBlueprint(
    template: ProviderTemplate,
    blueprint: {
      bodyText: string;
      category: string;
      footerText: string | null;
      languageCode: string;
      providerTemplateName: string;
    },
  ): boolean {
    return providerTemplateMatchesBlueprint(template, blueprint);
  }

  private assertUniqueProviderTemplates(templates: ProviderTemplate[]): void {
    const identities = new Set<string>();
    for (const template of templates) {
      const identity = `${template.name}\0${template.languageCode}`;
      if (identities.has(identity)) {
        throw templateSyncUnavailable('WHATSAPP_TEMPLATE_SYNC_REJECTED');
      }
      identities.add(identity);
    }
  }

  private parseParameterMappings(value: Prisma.JsonValue) {
    const result = updateMessageTemplateSchema.safeParse({
      parameterMappings: value,
    });
    if (!result.success || result.data.parameterMappings === undefined) {
      throw invalidTemplateSettings();
    }
    return result.data.parameterMappings;
  }

  private assertParameterMapping(
    components: Prisma.JsonValue,
    mappings: readonly string[],
  ): void {
    if (!Array.isArray(components)) throw invalidTemplateSettings();
    const body = components.find(
      (component) =>
        typeof component === 'object' &&
        component !== null &&
        !Array.isArray(component) &&
        typeof component.type === 'string' &&
        component.type.toUpperCase() === 'BODY',
    );
    const text =
      typeof body === 'object' &&
      body !== null &&
      !Array.isArray(body) &&
      typeof body.text === 'string'
        ? body.text
        : '';
    const positions = [
      ...new Set(
        [...text.matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1])),
      ),
    ].sort((left, right) => left - right);
    if (
      positions.length !== mappings.length ||
      positions.some((position, index) => position !== index + 1)
    ) {
      throw invalidTemplateSettings();
    }
  }

  private assertWorkflowAssignment(
    components: Prisma.JsonValue,
    mappings: readonly string[],
    purpose: string,
  ): void {
    if (purpose === businessInquiryFollowUpPurpose) {
      if (!businessInquiryFollowUpPreview(components, mappings))
        throw invalidTemplateSettings();
      return;
    }
    const businessPurpose =
      businessMeetingTemplatePurposeSchema.safeParse(purpose);
    if (businessPurpose.success) {
      if (
        !businessMeetingTemplateMappings(
          components,
          mappings,
          businessPurpose.data,
        )
      ) {
        throw invalidTemplateSettings();
      }
      return;
    }
    if (
      mappings.some(
        (source) => !templateParameterSourceSchema.safeParse(source).success,
      )
    ) {
      throw invalidTemplateSettings();
    }
    if (purpose === 'APPOINTMENT_REMINDER') {
      if (mappings.length === 0) throw invalidTemplateSettings();
      this.assertParameterMapping(components, mappings);
      return;
    }
    if (mappings.length > 0) throw invalidTemplateSettings();
    if (purpose === 'PATIENT_CONTACT') {
      this.assertParameterMapping(components, []);
    }
  }

  private serialize(record: {
    approvalStatus: string;
    category: string | null;
    componentsJson: Prisma.JsonValue;
    createdAt: Date;
    id: string;
    isActive: boolean;
    languageCode: string;
    parameterMappingJson: Prisma.JsonValue;
    provider: string;
    providerTemplateName: string;
    purpose: string;
    updatedAt: Date;
  }): MessageTemplate {
    return messageTemplateSchema.parse({
      approvalStatus: record.approvalStatus,
      category: record.category,
      components: record.componentsJson,
      createdAt: record.createdAt.toISOString(),
      id: record.id,
      isActive: record.isActive,
      languageCode: record.languageCode,
      parameterMappings: record.parameterMappingJson,
      provider: record.provider,
      providerTemplateName: record.providerTemplateName,
      purpose: record.purpose,
      updatedAt: record.updatedAt.toISOString(),
    });
  }

  private snapshot(template: MessageTemplate): Prisma.InputJsonObject {
    return {
      ...template,
      components: template.components as Prisma.InputJsonArray,
    };
  }
}
