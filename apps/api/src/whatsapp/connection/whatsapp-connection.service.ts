import { whatsappConnectionReadiness } from '@clinic/whatsapp';
import { randomBytes } from 'node:crypto';

import { ConflictException, Inject, Injectable } from '@nestjs/common';

import {
  saveWhatsappConnectionSchema,
  testWhatsappConnectionSchema,
  updateWhatsappAccessTokenSchema,
  whatsappConnectionTestResultSchema,
  whatsappConnectionSchema,
  type SaveWhatsappConnection,
  type TestWhatsappConnection,
  type UpdateWhatsappAccessToken,
  type WhatsappConnection,
  type WhatsappConnectionTestResult,
} from '@clinic/contracts';

import { AuditService } from '../../audit/audit.service.js';
import { DatabaseService } from '../../database/database.service.js';
import { currentRequestId } from '../../common/request-context.js';
import { CredentialCipher } from '../credentials/credential-cipher.js';
import {
  MESSAGING_PROVIDER,
  type MessagingProvider,
  MessagingProviderError,
} from '../provider/messaging-provider.js';
import {
  OutboundMessageError,
  OutboundMessageService,
} from '../outbound/outbound-message.service.js';
import {
  whatsappConnectionConflict,
  whatsappTestTemplateUnavailable,
} from './whatsapp-connection.errors.js';

@Injectable()
export class WhatsappConnectionService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
    private readonly cipher: CredentialCipher,
    private readonly outbound: OutboundMessageService,
    @Inject(MESSAGING_PROVIDER)
    private readonly provider: MessagingProvider,
  ) {}

  async get(clinicId: string): Promise<WhatsappConnection> {
    const [connection, templates] = await Promise.all([
      this.database.client.whatsAppConnection.findUnique({
        where: { clinicId },
      }),
      this.database.client.messageTemplate.findMany({
        orderBy: [{ updatedAt: 'desc' }],
        select: { approvalStatus: true, updatedAt: true },
        where: { clinicId },
      }),
    ]);
    const reasons = this.readinessReasons(connection);
    return whatsappConnectionSchema.parse({
      configured:
        connection !== null && connection.connectionStatus !== 'DISABLED',
      id: connection?.id ?? null,
      provider: connection === null ? null : 'META',
      wabaId: connection?.wabaId ?? null,
      phoneNumberId: connection?.phoneNumberId ?? null,
      displayPhoneNumber: connection?.displayPhoneNumber ?? null,
      businessAccountName: connection?.businessAccountName ?? null,
      connectionStatus: connection?.connectionStatus ?? null,
      ready: connection !== null && reasons.length === 0,
      readinessReasons: reasons,
      credentialsStatus: connection?.credentialsStatus ?? null,
      assetsStatus: connection?.assetsStatus ?? null,
      subscriptionStatus: connection?.subscriptionStatus ?? null,
      phoneRegistrationStatus: connection?.phoneRegistrationStatus ?? null,
      credentialsValidatedAt:
        connection?.credentialsValidatedAt?.toISOString() ?? null,
      assetsValidatedAt: connection?.assetsValidatedAt?.toISOString() ?? null,
      callbackVerifiedAt: connection?.callbackVerifiedAt?.toISOString() ?? null,
      subscriptionUpdatedAt:
        connection?.subscriptionUpdatedAt?.toISOString() ?? null,
      phoneRegisteredAt: connection?.phoneRegisteredAt?.toISOString() ?? null,
      lastWebhookAt: connection?.lastWebhookAt?.toISOString() ?? null,
      hasRecentWebhook:
        connection?.lastWebhookAt !== null &&
        connection?.lastWebhookAt !== undefined &&
        connection.lastWebhookAt.getTime() >= Date.now() - 24 * 60 * 60 * 1_000,
      lastSuccessfulOutboundAt:
        connection?.lastSuccessfulOutboundAt?.toISOString() ?? null,
      hasSuccessfulOutbound: connection?.lastSuccessfulOutboundAt != null,
      lastErrorCode: connection?.lastErrorCode ?? null,
      lastErrorAt: connection?.lastErrorAt?.toISOString() ?? null,
      disconnectedAt: connection?.disconnectedAt?.toISOString() ?? null,
      templateCount: templates.length,
      approvedTemplateCount: templates.filter(
        ({ approvalStatus }) => approvalStatus === 'APPROVED',
      ).length,
      lastTemplateSyncAt: templates[0]?.updatedAt.toISOString() ?? null,
    });
  }

  async test(
    clinicId: string,
    actorUserId: string,
    rawInput: TestWhatsappConnection,
  ): Promise<WhatsappConnectionTestResult> {
    const input = testWhatsappConnectionSchema.parse(rawInput);
    const template = await this.database.client.messageTemplate.findFirst({
      where: {
        approvalStatus: 'APPROVED',
        category: 'UTILITY',
        clinicId,
        id: input.templateId,
        isActive: true,
        provider: 'META',
        purpose: 'PATIENT_CONTACT',
      },
    });
    if (template === null) throw whatsappTestTemplateUnavailable();
    const mappings = Array.isArray(template.parameterMappingJson)
      ? template.parameterMappingJson
      : [];
    if (mappings.length > 0) throw whatsappTestTemplateUnavailable();
    try {
      const queued = await this.outbound.queueMessage({
        clinicId,
        content: {
          languageCode: template.languageCode,
          templateName: template.providerTemplateName,
          type: 'TEMPLATE',
        },
        conversationId: input.conversationId,
        senderType: 'USER',
        sentByUserId: actorUserId,
      });
      await this.audit.record(this.database.client, {
        action: 'WHATSAPP_TEST_MESSAGE_QUEUED',
        actorUserId,
        after: {
          conversationId: input.conversationId,
          messageId: queued.id,
          templateId: template.id,
        },
        before: {},
        clinicId,
        entityId: queued.id,
        entityType: 'MESSAGE',
        requestId: currentRequestId(),
      });
      return whatsappConnectionTestResultSchema.parse({
        messageId: queued.id,
        status: queued.status,
      });
    } catch (error: unknown) {
      if (error instanceof OutboundMessageError) {
        throw new ConflictException({
          code: error.code,
          message: 'The test message could not be queued.',
        });
      }
      throw error;
    }
  }

  async save(
    clinicId: string,
    actorUserId: string,
    rawInput: SaveWhatsappConnection,
  ): Promise<WhatsappConnection> {
    const input = saveWhatsappConnectionSchema.parse(rawInput);
    const access = this.cipher.encrypt(input.accessToken);
    const verify = this.cipher.encrypt(input.verifyToken);
    try {
      await this.database.client.$transaction(async (transaction) => {
        await transaction.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
        const before = await transaction.whatsAppConnection.findUnique({
          where: { clinicId },
        });
        const connection = await transaction.whatsAppConnection.upsert({
          create: {
            accessTokenCiphertext: access.ciphertext,
            businessAccountName: input.businessAccountName ?? null,
            clinicId,
            connectionStatus: 'PENDING',
            assetsStatus: 'UNVALIDATED',
            credentialsStatus: 'STORED',
            subscriptionStatus: 'NOT_CONFIGURED',
            phoneRegistrationStatus: 'NOT_REGISTERED',
            displayPhoneNumber: input.displayPhoneNumber,
            phoneNumberId: input.phoneNumberId,
            provider: 'META',
            tokenKeyVersion: access.keyVersion,
            verifyTokenCiphertext: verify.ciphertext,
            verifyTokenHash: this.cipher.hashLookup(input.verifyToken),
            wabaId: input.wabaId,
          },
          update: {
            accessTokenCiphertext: access.ciphertext,
            businessAccountName: input.businessAccountName ?? null,
            connectionStatus: 'PENDING',
            assetsStatus: 'UNVALIDATED',
            assetsValidatedAt: null,
            callbackVerifiedAt: null,
            credentialsStatus: 'STORED',
            credentialsValidatedAt: null,
            disconnectedAt: null,
            lastErrorAt: null,
            lastErrorCode: null,
            subscriptionStatus: 'NOT_CONFIGURED',
            subscriptionUpdatedAt: null,
            phoneRegisteredAt: null,
            phoneRegistrationStatus: 'NOT_REGISTERED',
            registrationPinCiphertext: null,
            signupAttemptId: null,
            displayPhoneNumber: input.displayPhoneNumber,
            phoneNumberId: input.phoneNumberId,
            provider: 'META',
            tokenKeyVersion: access.keyVersion,
            verifyTokenCiphertext: verify.ciphertext,
            verifyTokenHash: this.cipher.hashLookup(input.verifyToken),
            wabaId: input.wabaId,
          },
          where: { clinicId },
        });
        if (before && before.wabaId !== input.wabaId) {
          await transaction.messageTemplate.updateMany({
            where: { clinicId, provider: 'META' },
            data: { approvalStatus: 'UNKNOWN' },
          });
        }
        await this.audit.record(transaction, {
          action:
            before === null
              ? 'WHATSAPP_CONNECTION_CREATED'
              : 'WHATSAPP_CONNECTION_UPDATED',
          actorUserId,
          after: this.snapshot(connection),
          before: before === null ? {} : this.snapshot(before),
          clinicId,
          entityId: connection.id,
          entityType: 'WHATSAPP_CONNECTION',
          requestId: currentRequestId(),
        });
      });
    } catch (error: unknown) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        throw whatsappConnectionConflict();
      }
      throw error;
    }
    return this.get(clinicId);
  }

  async validate(
    clinicId: string,
    actorUserId: string,
  ): Promise<WhatsappConnection> {
    const connection = await this.database.client.whatsAppConnection.findUnique(
      {
        where: { clinicId },
      },
    );
    if (connection === null || connection.connectionStatus === 'DISABLED') {
      throw new ConflictException({
        code: 'WHATSAPP_CONNECTION_NOT_CONFIGURED',
        message: 'Save the WhatsApp connection before validating it.',
      });
    }
    let accessToken: string;
    try {
      accessToken = this.cipher.decrypt(
        connection.accessTokenCiphertext,
        connection.tokenKeyVersion,
      );
    } catch {
      await this.recordValidationFailure(
        connection.id,
        'CREDENTIAL_DECRYPTION_FAILED',
      );
      throw new ConflictException({
        code: 'WHATSAPP_CREDENTIAL_VALIDATION_FAILED',
        message: 'The stored WhatsApp credential cannot be used.',
      });
    }
    try {
      const validated = await this.provider.validateConnection({
        accessToken,
        businessAccountId: connection.wabaId,
        phoneNumberId: connection.phoneNumberId,
      });
      const now = new Date();
      await this.database.client.$transaction(async (transaction) => {
        const after = await transaction.whatsAppConnection.update({
          data: {
            assetsStatus: 'VALIDATED',
            assetsValidatedAt: now,
            ...(validated.businessAccountName === undefined
              ? {}
              : { businessAccountName: validated.businessAccountName }),
            credentialsStatus: 'VALIDATED',
            credentialsValidatedAt: now,
            ...(validated.displayPhoneNumber === undefined
              ? {}
              : { displayPhoneNumber: validated.displayPhoneNumber }),
            lastErrorAt: null,
            lastErrorCode: null,
          },
          where: { id: connection.id },
        });
        await this.audit.record(transaction, {
          action: 'WHATSAPP_CONNECTION_VALIDATED',
          actorUserId,
          after: this.snapshot(after),
          before: this.snapshot(connection),
          clinicId,
          entityId: connection.id,
          entityType: 'WHATSAPP_CONNECTION',
          requestId: currentRequestId(),
        });
      });
      return await this.get(clinicId);
    } catch (error: unknown) {
      const code =
        error instanceof MessagingProviderError
          ? error.code
          : 'PROVIDER_TRANSIENT_FAILURE';
      await this.recordValidationFailure(connection.id, code);
      throw new ConflictException({
        code: 'WHATSAPP_CREDENTIAL_VALIDATION_FAILED',
        message:
          'Meta could not validate the WABA, phone number, and credential.',
      });
    }
  }

  async updateAccessToken(
    clinicId: string,
    actorUserId: string,
    rawInput: UpdateWhatsappAccessToken,
  ): Promise<WhatsappConnection> {
    const input = updateWhatsappAccessTokenSchema.parse(rawInput);
    const before = await this.database.client.whatsAppConnection.findUnique({
      where: { clinicId },
    });
    if (before === null || before.connectionStatus === 'DISABLED') {
      throw new ConflictException({
        code: 'WHATSAPP_CONNECTION_NOT_CONFIGURED',
        message: 'Connect WhatsApp before replacing its access token.',
      });
    }

    let verifyToken: string;
    let registrationPin: string | null;
    try {
      verifyToken = this.cipher.decrypt(
        before.verifyTokenCiphertext,
        before.tokenKeyVersion,
      );
      registrationPin =
        before.registrationPinCiphertext === null
          ? null
          : this.cipher.decrypt(
              before.registrationPinCiphertext,
              before.tokenKeyVersion,
            );
    } catch {
      throw new ConflictException({
        code: 'WHATSAPP_CREDENTIAL_VALIDATION_FAILED',
        message: 'The saved webhook credential could not be preserved.',
      });
    }

    let validated: Awaited<ReturnType<MessagingProvider['validateConnection']>>;
    try {
      validated = await this.provider.validateConnection({
        accessToken: input.accessToken,
        businessAccountId: before.wabaId,
        phoneNumberId: before.phoneNumberId,
      });
    } catch {
      throw new ConflictException({
        code: 'WHATSAPP_CREDENTIAL_VALIDATION_FAILED',
        message: 'Meta rejected the new access token.',
      });
    }

    const access = this.cipher.encrypt(input.accessToken);
    const verify = this.cipher.encrypt(verifyToken);
    const encryptedRegistrationPin =
      registrationPin === null ? null : this.cipher.encrypt(registrationPin);
    const now = new Date();
    await this.database.client.$transaction(async (transaction) => {
      const after = await transaction.whatsAppConnection.update({
        data: {
          accessTokenCiphertext: access.ciphertext,
          assetsStatus: 'VALIDATED',
          assetsValidatedAt: now,
          ...(validated.businessAccountName === undefined
            ? {}
            : { businessAccountName: validated.businessAccountName }),
          connectionStatus:
            before.callbackVerifiedAt !== null &&
            before.subscriptionStatus === 'SUBSCRIBED' &&
            before.phoneRegistrationStatus === 'REGISTERED'
              ? 'CONNECTED'
              : 'PENDING',
          credentialsStatus: 'VALIDATED',
          credentialsValidatedAt: now,
          ...(validated.displayPhoneNumber === undefined
            ? {}
            : { displayPhoneNumber: validated.displayPhoneNumber }),
          lastErrorAt: null,
          lastErrorCode: null,
          tokenKeyVersion: access.keyVersion,
          verifyTokenCiphertext: verify.ciphertext,
          registrationPinCiphertext:
            encryptedRegistrationPin?.ciphertext ?? null,
          signupAttemptId: null,
        },
        where: { id: before.id },
      });
      await this.audit.record(transaction, {
        action: 'WHATSAPP_ACCESS_TOKEN_UPDATED',
        actorUserId,
        after: this.snapshot(after),
        before: this.snapshot(before),
        clinicId,
        entityId: before.id,
        entityType: 'WHATSAPP_CONNECTION',
        requestId: currentRequestId(),
      });
    });
    return this.get(clinicId);
  }

  async subscribe(
    clinicId: string,
    actorUserId: string,
  ): Promise<WhatsappConnection> {
    const [connection, platformState] = await Promise.all([
      this.database.client.whatsAppConnection.findUnique({
        where: { clinicId },
      }),
      this.database.client.whatsAppPlatformState.findUnique({
        where: { provider: 'META' },
      }),
    ]);
    if (
      connection === null ||
      connection.connectionStatus === 'DISABLED' ||
      connection.credentialsStatus !== 'VALIDATED' ||
      connection.assetsStatus !== 'VALIDATED' ||
      connection.phoneRegistrationStatus !== 'REGISTERED'
    ) {
      throw new ConflictException({
        code: 'WHATSAPP_CONNECTION_NOT_VALIDATED',
        message:
          'Validate the credentials, WABA, and phone before subscribing.',
      });
    }
    let accessToken: string;
    try {
      accessToken = this.cipher.decrypt(
        connection.accessTokenCiphertext,
        connection.tokenKeyVersion,
      );
    } catch {
      throw new ConflictException({
        code: 'WHATSAPP_CREDENTIAL_VALIDATION_FAILED',
        message: 'The stored WhatsApp credential cannot be used.',
      });
    }
    try {
      await this.provider.subscribeBusinessAccount({
        accessToken,
        businessAccountId: connection.wabaId,
      });
      const now = new Date();
      await this.database.client.$transaction(async (transaction) => {
        const after = await transaction.whatsAppConnection.update({
          data: {
            callbackVerifiedAt: platformState?.callbackVerifiedAt ?? null,
            connectionStatus:
              platformState?.callbackVerifiedAt &&
              connection.phoneRegistrationStatus === 'REGISTERED'
                ? 'CONNECTED'
                : 'PENDING',
            lastErrorAt: null,
            lastErrorCode: null,
            subscriptionStatus: 'SUBSCRIBED',
            subscriptionUpdatedAt: now,
          },
          where: { id: connection.id },
        });
        await this.audit.record(transaction, {
          action: 'WHATSAPP_WABA_SUBSCRIBED',
          actorUserId,
          after: this.snapshot(after),
          before: this.snapshot(connection),
          clinicId,
          entityId: connection.id,
          entityType: 'WHATSAPP_CONNECTION',
          requestId: currentRequestId(),
        });
      });
      return await this.get(clinicId);
    } catch (error: unknown) {
      const code =
        error instanceof MessagingProviderError
          ? error.code
          : 'PROVIDER_TRANSIENT_FAILURE';
      await this.database.client.whatsAppConnection.update({
        data: {
          connectionStatus: 'ERROR',
          lastErrorAt: new Date(),
          lastErrorCode: code,
          subscriptionStatus: 'ERROR',
          subscriptionUpdatedAt: new Date(),
        },
        where: { id: connection.id },
      });
      throw new ConflictException({
        code: 'WHATSAPP_SUBSCRIPTION_FAILED',
        message: 'Meta could not subscribe this WABA to the provider app.',
      });
    }
  }

  async rotateCredentials(
    clinicId: string,
    actorUserId: string,
  ): Promise<WhatsappConnection> {
    await this.database.client.$transaction(async (transaction) => {
      const before = await transaction.whatsAppConnection.findUnique({
        where: { clinicId },
      });
      if (
        before === null ||
        before.tokenKeyVersion === this.cipher.currentKeyVersion()
      ) {
        return;
      }
      const access = this.cipher.encrypt(
        this.cipher.decrypt(
          before.accessTokenCiphertext,
          before.tokenKeyVersion,
        ),
      );
      const verify = this.cipher.encrypt(
        this.cipher.decrypt(
          before.verifyTokenCiphertext,
          before.tokenKeyVersion,
        ),
      );
      const registrationPin =
        before.registrationPinCiphertext === null
          ? null
          : this.cipher.encrypt(
              this.cipher.decrypt(
                before.registrationPinCiphertext,
                before.tokenKeyVersion,
              ),
            );
      const after = await transaction.whatsAppConnection.update({
        data: {
          accessTokenCiphertext: access.ciphertext,
          tokenKeyVersion: access.keyVersion,
          verifyTokenCiphertext: verify.ciphertext,
          registrationPinCiphertext: registrationPin?.ciphertext ?? null,
        },
        where: { id: before.id },
      });
      await this.audit.record(transaction, {
        action: 'WHATSAPP_CREDENTIALS_ROTATED',
        actorUserId,
        after: {
          ...this.snapshot(after),
          tokenKeyVersion: after.tokenKeyVersion,
        },
        before: {
          ...this.snapshot(before),
          tokenKeyVersion: before.tokenKeyVersion,
        },
        clinicId,
        entityId: before.id,
        entityType: 'WHATSAPP_CONNECTION',
        requestId: currentRequestId(),
      });
    });
    return this.get(clinicId);
  }

  async disconnect(
    clinicId: string,
    actorUserId: string,
  ): Promise<WhatsappConnection> {
    const connection = await this.database.client.whatsAppConnection.findUnique(
      {
        where: { clinicId },
      },
    );
    if (connection === null || connection.connectionStatus === 'DISABLED') {
      return this.get(clinicId);
    }
    const otherActiveConnections =
      await this.database.client.whatsAppConnection.count({
        where: {
          connectionStatus: { not: 'DISABLED' },
          id: { not: connection.id },
          provider: connection.provider,
          wabaId: connection.wabaId,
        },
      });
    let accessToken: string;
    try {
      accessToken = this.cipher.decrypt(
        connection.accessTokenCiphertext,
        connection.tokenKeyVersion,
      );
      if (otherActiveConnections === 0) {
        await this.provider.unsubscribeBusinessAccount({
          accessToken,
          businessAccountId: connection.wabaId,
        });
      }
    } catch (error: unknown) {
      const code =
        error instanceof MessagingProviderError
          ? error.code
          : 'PROVIDER_TRANSIENT_FAILURE';
      await this.database.client.whatsAppConnection.update({
        data: { lastErrorAt: new Date(), lastErrorCode: code },
        where: { id: connection.id },
      });
      throw new ConflictException({
        code: 'WHATSAPP_DISCONNECT_FAILED',
        message:
          'Meta could not unsubscribe this WhatsApp account. The connection remains active so the operation can be retried safely.',
      });
    }
    const accessTombstone = this.cipher.encrypt(
      randomBytes(32).toString('base64url'),
    );
    const verifyTombstone = this.cipher.encrypt(
      randomBytes(32).toString('base64url'),
    );
    const registrationPinTombstone = this.cipher.encrypt(
      randomBytes(32).toString('base64url'),
    );
    await this.database.client.$transaction(async (transaction) => {
      const before = await transaction.whatsAppConnection.findUnique({
        where: { clinicId },
      });
      if (before === null || before.connectionStatus === 'DISABLED') return;
      const after = await transaction.whatsAppConnection.update({
        data: {
          accessTokenCiphertext: accessTombstone.ciphertext,
          connectionStatus: 'DISABLED',
          credentialsStatus: 'REVOKED',
          disconnectedAt: new Date(),
          lastErrorAt: null,
          lastErrorCode: null,
          subscriptionStatus: 'NOT_CONFIGURED',
          subscriptionUpdatedAt: new Date(),
          phoneRegisteredAt: null,
          phoneRegistrationStatus: 'NOT_REGISTERED',
          registrationPinCiphertext: registrationPinTombstone.ciphertext,
          signupAttemptId: null,
          tokenKeyVersion: accessTombstone.keyVersion,
          verifyTokenCiphertext: verifyTombstone.ciphertext,
          verifyTokenHash: null,
        },
        where: { id: before.id },
      });
      await this.audit.record(transaction, {
        action: 'WHATSAPP_CONNECTION_DISABLED',
        actorUserId,
        after: this.snapshot(after),
        before: this.snapshot(before),
        clinicId,
        entityId: before.id,
        entityType: 'WHATSAPP_CONNECTION',
        requestId: currentRequestId(),
      });
    });
    return this.get(clinicId);
  }

  private async recordValidationFailure(
    connectionId: string,
    code: string,
  ): Promise<void> {
    await this.database.client.whatsAppConnection.update({
      data: {
        assetsStatus: 'INVALID',
        connectionStatus: 'ERROR',
        credentialsStatus:
          code === 'PROVIDER_AUTHENTICATION_FAILED' ? 'INVALID' : 'STORED',
        lastErrorAt: new Date(),
        lastErrorCode: code,
      },
      where: { id: connectionId },
    });
  }

  private readinessReasons(
    connection: {
      assetsStatus: string;
      callbackVerifiedAt: Date | null;
      connectionStatus: string;
      credentialsStatus: string;
      subscriptionStatus: string;
      phoneRegistrationStatus: string;
    } | null,
  ): string[] {
    return whatsappConnectionReadiness(connection);
  }

  private snapshot(connection: {
    assetsStatus: string;
    businessAccountName: string | null;
    connectionStatus: string;
    credentialsStatus: string;
    displayPhoneNumber: string;
    phoneNumberId: string;
    provider: string;
    subscriptionStatus: string;
    phoneRegistrationStatus: string;
    wabaId: string;
  }) {
    return {
      assetsStatus: connection.assetsStatus,
      businessAccountName: connection.businessAccountName,
      connectionStatus: connection.connectionStatus,
      credentialsStatus: connection.credentialsStatus,
      displayPhoneNumber: connection.displayPhoneNumber,
      phoneNumberId: connection.phoneNumberId,
      provider: connection.provider,
      subscriptionStatus: connection.subscriptionStatus,
      phoneRegistrationStatus: connection.phoneRegistrationStatus,
      wabaId: connection.wabaId,
    };
  }
}
