import {
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';

import {
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import {
  bootstrapPlatformOwnerSchema,
  completeEmbeddedSignupSchema,
  embeddedSignupSessionSchema,
  ownerInvitationSchema,
  platformClinicSchema,
  providerMessageRefreshSchema,
  provisionClinicSchema,
  provisionedClinicSchema,
  updateOwnerInvitationEmailSchema,
  updatePlatformClinicStatusSchema,
  type BootstrapPlatformOwner,
  type CompleteEmbeddedSignup,
  type EmbeddedSignupSession,
  type OwnerInvitation,
  type PlatformClinic,
  type ProviderMessageOption,
  type ProviderMessageRefresh,
  type ProvisionClinic,
  type ProvisionedClinic,
  type UpdateOwnerInvitationEmail,
  type UpdatePlatformClinicStatus,
  type WhatsappConnection,
} from '@clinic/contracts';
import { currentRequestId } from '../common/request-context.js';

import { AuditService } from '../audit/audit.service.js';
import { PasswordHasher } from '../auth/password-hasher.service.js';
import { OwnerActivationService } from '../auth/owner-activation.service.js';
import { DatabaseService } from '../database/database.service.js';
import { CredentialCipher } from '../whatsapp/credentials/credential-cipher.js';
import {
  MESSAGING_PROVIDER,
  type MessagingProvider,
  MessagingProviderError,
} from '../whatsapp/provider/messaging-provider.js';
import { WhatsappConnectionService } from '../whatsapp/connection/whatsapp-connection.service.js';
import { MessageTemplateService } from '../whatsapp/templates/message-template.service.js';

const PLATFORM_BOOTSTRAP_LOCK_KEY = 'platform-owner-bootstrap';

@Injectable()
export class PlatformService {
  constructor(
    private readonly database: DatabaseService,
    private readonly hasher: PasswordHasher,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly cipher: CredentialCipher,
    private readonly connections: WhatsappConnectionService,
    private readonly templates: MessageTemplateService,
    private readonly ownerActivation: OwnerActivationService,
    @Inject(MESSAGING_PROVIDER) private readonly provider: MessagingProvider,
  ) {}

  async bootstrap(
    suppliedToken: string | undefined,
    rawInput: BootstrapPlatformOwner,
  ): Promise<{ userId: string }> {
    this.assertBootstrapToken(suppliedToken);
    const input = bootstrapPlatformOwnerSchema.parse(rawInput);
    const passwordHash = await this.hasher.hash(input.password);
    try {
      const user = await this.database.client.$transaction(
        async (transaction) => {
          await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${PLATFORM_BOOTSTRAP_LOCK_KEY}, 0))::text`;
          const existing = await transaction.user.count({
            where: { platformRole: 'PLATFORM_OWNER' },
          });
          if (existing !== 0) throw new Error('PLATFORM_ALREADY_BOOTSTRAPPED');
          return transaction.user.create({
            data: {
              email: input.email.trim().toLowerCase(),
              name: input.name,
              passwordHash,
              platformRole: 'PLATFORM_OWNER',
            },
          });
        },
      );
      return { userId: user.id };
    } catch (error: unknown) {
      if (
        error instanceof Error &&
        error.message === 'PLATFORM_ALREADY_BOOTSTRAPPED'
      ) {
        throw new ConflictException({
          code: 'PLATFORM_ALREADY_BOOTSTRAPPED',
          message: 'The first Platform Owner already exists.',
        });
      }
      throw error;
    }
  }

  async provisionClinic(
    actorUserId: string,
    rawInput: ProvisionClinic,
    portfolioWorkspace = false,
  ): Promise<ProvisionedClinic> {
    const input = provisionClinicSchema.parse(rawInput);
    const ownerEmail = input.owner.email.trim().toLowerCase();
    // Business slugs are identifiers, not the name; use a random suffix so
    // equal names and non-Latin names never compete for the same slug.
    const namePart =
      input.clinic.name
        .normalize('NFKD')
        .toLowerCase()
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 66)
        .replace(/-+$/g, '') || 'business';
    const slug = portfolioWorkspace
      ? `${namePart}-${randomBytes(6).toString('hex')}`
      : input.clinic.slug;
    if (!slug) {
      throw new ConflictException({
        code: 'CLINIC_SLUG_REQUIRED',
        message: 'Clinic slug is required.',
      });
    }
    try {
      const provisioned = await this.database.client.$transaction(
        async (transaction) => {
          // Share the registration lock with public signup, then lock any
          // existing account to prevent concurrent provider claims.
          await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'business-signup:' + ownerEmail}, 0))::text`;
          const existingOwner = await transaction.user.findFirst({
            where: { OR: [{ email: ownerEmail }, { loginId: ownerEmail }] },
            select: { id: true },
          });
          if (existingOwner) {
            await transaction.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${existingOwner.id}::uuid FOR UPDATE`;
            const lockedOwner = await transaction.user.findUniqueOrThrow({
              where: { id: existingOwner.id },
              select: {
                email: true,
                emailVerifiedAt: true,
                platformRole: true,
                status: true,
              },
            });
            const assigned = await transaction.clinicUser.count({
              where: { userId: existingOwner.id },
            });
            if (
              lockedOwner.platformRole !== null ||
              lockedOwner.status !== 'ACTIVE' ||
              lockedOwner.emailVerifiedAt === null ||
              lockedOwner.email !== ownerEmail ||
              assigned !== 0
            ) {
              throw new ConflictException({
                code: 'OWNER_ACCOUNT_NOT_AVAILABLE',
                message:
                  'Owner account must be verified and not already assigned to another workspace.',
              });
            }
          }
          const clinic = await transaction.clinic.create({
            data: {
              ...input.clinic,
              slug,
              ...(portfolioWorkspace
                ? {
                    businessWorkspace: true,
                    portfolioProfile: {
                      create: {
                        category: 'OTHER',
                        ownerName: input.owner.name,
                      },
                    },
                  }
                : {}),
            },
          });
          const owner = existingOwner
            ? { id: existingOwner.id, email: ownerEmail }
            : await transaction.user.create({
                data: {
                  email: ownerEmail,
                  name: input.owner.name,
                  passwordHash: null,
                  status: 'PENDING_VERIFICATION',
                },
              });
          await transaction.clinicUser.create({
            data: { clinicId: clinic.id, role: 'OWNER', userId: owner.id },
          });
          await this.audit.record(transaction, {
            action: 'PLATFORM_CLINIC_PROVISIONED',
            actorUserId,
            after: {
              clinicName: clinic.name,
              ownerUserId: owner.id,
              reusedVerifiedOwner: !!existingOwner,
            },
            before: {},
            clinicId: clinic.id,
            entityId: clinic.id,
            entityType: 'CLINIC',
            requestId: currentRequestId(),
          });
          return provisionedClinicSchema.parse({
            clinicId: clinic.id,
            clinicName: clinic.name,
            ownerEmail: owner.email,
            ownerUserId: owner.id,
            activationEmailSent: false,
            activationEmailStatus: existingOwner ? 'NOT_REQUIRED' : 'PENDING',
            activationEmailAttemptedAt: null,
          });
        },
      );
      if (provisioned.activationEmailStatus === 'NOT_REQUIRED')
        return provisioned;
      const activation = await this.ownerActivation.issueForOwner(
        provisioned.ownerUserId,
      );
      return provisionedClinicSchema.parse({
        ...provisioned,
        activationEmailAttemptedAt:
          activation.attemptedAt?.toISOString() ?? null,
        activationEmailSent: activation.status === 'SENT',
        activationEmailStatus: activation.status,
      });
    } catch (error: unknown) {
      if (this.isUniqueConflict(error)) {
        throw new ConflictException({
          code: 'PLATFORM_CLINIC_OR_OWNER_CONFLICT',
          message: 'The workspace identifier or owner email is already in use.',
        });
      }
      throw error;
    }
  }

  async listClinics(): Promise<PlatformClinic[]> {
    const clinics = await this.database.client.clinic.findMany({
      include: {
        memberships: {
          include: {
            user: {
              include: {
                emailVerificationTokens: {
                  orderBy: { createdAt: 'desc' },
                  take: 1,
                },
              },
            },
          },
          orderBy: { createdAt: 'asc' },
          where: { role: 'OWNER', status: 'ACTIVE' },
        },
        whatsappConnections: true,
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      where: { deletedAt: null },
    });
    return clinics.map((clinic) => this.toPlatformClinic(clinic));
  }

  async resendOwnerInvitation(
    clinicId: string,
    actorUserId: string,
  ): Promise<OwnerInvitation> {
    const membership = await this.database.client.clinicUser.findFirst({
      include: { user: true },
      orderBy: { createdAt: 'asc' },
      where: {
        clinicId,
        role: 'OWNER',
        status: 'ACTIVE',
        user: { status: 'PENDING_VERIFICATION' },
      },
    });
    if (
      membership?.user.email === undefined ||
      membership.user.email === null
    ) {
      throw new ConflictException({
        code: 'OWNER_INVITATION_NOT_AVAILABLE',
        message: 'This clinic does not have a pending owner invitation.',
      });
    }
    const result = await this.ownerActivation.issueForOwner(membership.userId);
    await this.database.client.$transaction(async (transaction) => {
      await this.audit.record(transaction, {
        action: 'PLATFORM_OWNER_INVITATION_RETRIED',
        actorUserId,
        after: { deliveryStatus: result.status },
        before: {},
        clinicId,
        entityId: membership.userId,
        entityType: 'USER',
        requestId: currentRequestId(),
      });
    });
    return ownerInvitationSchema.parse({
      attemptedAt: result.attemptedAt?.toISOString() ?? null,
      clinicId,
      ownerEmail: membership.user.email,
      status: result.status,
    });
  }

  async updateOwnerInvitationEmail(
    clinicId: string,
    actorUserId: string,
    rawInput: UpdateOwnerInvitationEmail,
  ): Promise<OwnerInvitation> {
    const input = updateOwnerInvitationEmailSchema.parse(rawInput);
    const email = input.email.trim().toLowerCase();
    let ownerUserId: string;
    let previousEmail: string;

    try {
      const updated = await this.database.client.$transaction(
        async (transaction) => {
          const membership = await transaction.clinicUser.findFirst({
            include: { user: true },
            orderBy: { createdAt: 'asc' },
            where: { clinicId, role: 'OWNER', status: 'ACTIVE' },
          });
          if (
            membership?.user.email === undefined ||
            membership.user.email === null ||
            membership.user.status !== 'PENDING_VERIFICATION'
          ) {
            throw new Error('OWNER_INVITATION_NOT_AVAILABLE');
          }

          await transaction.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${membership.userId}::uuid FOR UPDATE`;
          const lockedOwner = await transaction.user.findUniqueOrThrow({
            where: { id: membership.userId },
          });
          if (
            lockedOwner.email === null ||
            lockedOwner.status !== 'PENDING_VERIFICATION'
          ) {
            throw new Error('OWNER_INVITATION_NOT_AVAILABLE');
          }
          const now = new Date();
          await transaction.emailVerificationToken.updateMany({
            data: { usedAt: now },
            where: { usedAt: null, userId: membership.userId },
          });
          const user = await transaction.user.update({
            data: { email },
            where: { id: membership.userId },
          });
          return {
            ownerUserId: user.id,
            previousEmail: lockedOwner.email,
          };
        },
      );
      ownerUserId = updated.ownerUserId;
      previousEmail = updated.previousEmail;
    } catch (error: unknown) {
      if (
        error instanceof Error &&
        error.message === 'OWNER_INVITATION_NOT_AVAILABLE'
      ) {
        throw new ConflictException({
          code: 'OWNER_INVITATION_NOT_AVAILABLE',
          message: 'Only a pending owner invitation email can be changed.',
        });
      }
      if (this.isUniqueConflict(error)) {
        throw new ConflictException({
          code: 'OWNER_EMAIL_ALREADY_IN_USE',
          message: 'This email address is already in use.',
        });
      }
      throw error;
    }

    const result = await this.ownerActivation.issueForOwner(ownerUserId);
    await this.database.client.$transaction(async (transaction) => {
      await this.audit.record(transaction, {
        action: 'PLATFORM_OWNER_INVITATION_EMAIL_UPDATED',
        actorUserId,
        after: { deliveryStatus: result.status, email },
        before: { email: previousEmail },
        clinicId,
        entityId: ownerUserId,
        entityType: 'USER',
        requestId: currentRequestId(),
      });
    });
    return ownerInvitationSchema.parse({
      attemptedAt: result.attemptedAt?.toISOString() ?? null,
      clinicId,
      ownerEmail: email,
      status: result.status,
    });
  }

  async updateClinicStatus(
    clinicId: string,
    actorUserId: string,
    rawInput: UpdatePlatformClinicStatus,
  ): Promise<PlatformClinic> {
    const input = updatePlatformClinicStatusSchema.parse(rawInput);
    await this.requireClinic(clinicId);

    return this.database.client.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
      const before = await transaction.clinic.findUniqueOrThrow({
        include: {
          memberships: {
            include: {
              user: {
                include: {
                  emailVerificationTokens: {
                    orderBy: { createdAt: 'desc' },
                    take: 1,
                  },
                },
              },
            },
            orderBy: { createdAt: 'asc' },
            where: { role: 'OWNER', status: 'ACTIVE' },
          },
          whatsappConnections: true,
        },
        where: { id: clinicId },
      });

      if (before.deletedAt !== null && input.status === 'ACTIVE') {
        throw new ConflictException({
          code: 'CLINIC_DELETED',
          message: 'Restore this deleted clinic before activating it.',
        });
      }

      if (before.status === input.status) {
        return this.toPlatformClinic(before);
      }

      const clinic = await transaction.clinic.update({
        data: { status: input.status },
        include: {
          memberships: {
            include: {
              user: {
                include: {
                  emailVerificationTokens: {
                    orderBy: { createdAt: 'desc' },
                    take: 1,
                  },
                },
              },
            },
            orderBy: { createdAt: 'asc' },
            where: { role: 'OWNER', status: 'ACTIVE' },
          },
          whatsappConnections: true,
        },
        where: { id: clinicId },
      });
      await this.audit.record(transaction, {
        action: 'PLATFORM_CLINIC_STATUS_UPDATED',
        actorUserId,
        after: { status: clinic.status },
        before: { status: before.status },
        clinicId,
        entityId: clinicId,
        entityType: 'CLINIC',
        requestId: currentRequestId(),
      });

      return this.toPlatformClinic(clinic);
    });
  }

  async listClinicMessageOptions(
    clinicId: string,
  ): Promise<ProviderMessageOption[]> {
    await this.requireClinic(clinicId);
    return this.templates.options(clinicId);
  }

  async setupClinicMessageOption(
    clinicId: string,
    optionId: string,
    actorUserId: string,
  ): Promise<ProviderMessageOption> {
    await this.requireClinic(clinicId);
    return this.templates.setupOption(clinicId, optionId, actorUserId);
  }

  async refreshClinicMessageOptions(
    clinicId: string,
    actorUserId: string,
  ): Promise<ProviderMessageRefresh> {
    await this.requireClinic(clinicId);
    const synchronized = await this.templates.sync(clinicId, actorUserId);
    const options = await this.templates.options(clinicId);
    return providerMessageRefreshSchema.parse({
      options,
      synchronizedAt: synchronized.synchronizedAt,
      templates: synchronized.templates.map(
        ({
          approvalStatus,
          category,
          id,
          isActive,
          languageCode,
          provider,
          providerTemplateName,
          purpose,
          updatedAt,
        }) => ({
          approvalStatus,
          category,
          id,
          isActive,
          languageCode,
          provider,
          providerTemplateName,
          purpose,
          updatedAt,
        }),
      ),
    });
  }

  async createSignupSession(
    clinicId: string,
    actorUserId: string,
  ): Promise<EmbeddedSignupSession> {
    await this.database.client.clinic.findUniqueOrThrow({
      where: { id: clinicId },
    });
    const appId = this.requiredMetaSetting('META_APP_ID');
    const configId = this.requiredMetaSetting('META_EMBEDDED_SIGNUP_CONFIG_ID');
    this.requiredMetaSetting('META_EMBEDDED_SIGNUP_REDIRECT_URI');
    const state = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 10 * 60 * 1_000);
    await this.database.client.whatsAppOnboardingSession.create({
      data: {
        clinicId,
        createdByUserId: actorUserId,
        expiresAt,
        stateHash: this.hash(state),
      },
    });
    return embeddedSignupSessionSchema.parse({
      appId,
      configId,
      expiresAt: expiresAt.toISOString(),
      graphApiVersion:
        this.config.get<string>('WHATSAPP_GRAPH_API_VERSION') ?? 'v23.0',
      state,
    });
  }

  async completeSignup(
    clinicId: string,
    actorUserId: string,
    rawInput: CompleteEmbeddedSignup,
  ): Promise<WhatsappConnection> {
    const input = completeEmbeddedSignupSchema.parse(rawInput);
    const stateHash = this.hash(input.state);
    const session =
      await this.database.client.whatsAppOnboardingSession.findUnique({
        where: { stateHash },
      });
    if (
      session?.clinicId !== clinicId ||
      session.createdByUserId !== actorUserId ||
      session.expiresAt <= new Date()
    ) {
      throw new ConflictException({
        code: 'EMBEDDED_SIGNUP_SESSION_INVALID',
        message: 'The Embedded Signup session is expired or already used.',
      });
    }
    const claimed =
      await this.database.client.whatsAppOnboardingSession.updateMany({
        data: { usedAt: new Date() },
        where: {
          id: session.id,
          usedAt: null,
        },
      });
    if (claimed.count !== 1) {
      throw new ConflictException({
        code: 'EMBEDDED_SIGNUP_SESSION_INVALID',
        message: 'The Embedded Signup session is expired or already used.',
      });
    }
    const appId = this.requiredMetaSetting('META_APP_ID');
    const appSecret = this.requiredMetaSetting('META_APP_SECRET');
    const accessToken = await this.provider.exchangeEmbeddedSignupCode({
      appId,
      appSecret,
      code: input.code,
    });
    const validated = await this.provider.validateConnection({
      accessToken,
      businessAccountId: input.wabaId,
      phoneNumberId: input.phoneNumberId,
    });
    const access = this.cipher.encrypt(accessToken);
    const internalVerifyToken = randomBytes(32).toString('base64url');
    const internalVerify = this.cipher.encrypt(internalVerifyToken);
    const now = new Date();
    let staged: {
      attemptId: string;
      connectionId: string;
      phoneNumberId: string;
      registrationPin: string;
      wabaId: string;
    };
    try {
      staged = await this.database.client.$transaction(async (transaction) => {
        await transaction.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
        const platformState =
          await transaction.whatsAppPlatformState.findUnique({
            where: { provider: 'META' },
          });
        const conflictingConnection =
          await transaction.whatsAppConnection.findFirst({
            select: { id: true },
            where: {
              clinicId: { not: clinicId },
              phoneNumberId: input.phoneNumberId,
              provider: 'META',
            },
          });
        if (conflictingConnection !== null) {
          throw new ConflictException({
            code: 'WHATSAPP_CONNECTION_CONFLICT',
            message: 'That WhatsApp phone number is already assigned.',
          });
        }
        const existing = await transaction.whatsAppConnection.findUnique({
          where: { clinicId },
        });
        const registrationPin = this.registrationPin(
          existing,
          input.phoneNumberId,
        );
        const encryptedRegistrationPin = this.cipher.encrypt(registrationPin);
        const connection = await transaction.whatsAppConnection.upsert({
          create: {
            accessTokenCiphertext: access.ciphertext,
            assetsStatus: 'VALIDATED',
            assetsValidatedAt: now,
            businessAccountName: validated.businessAccountName ?? null,
            callbackVerifiedAt: platformState?.callbackVerifiedAt ?? null,
            clinicId,
            connectionStatus: 'PENDING',
            credentialsStatus: 'VALIDATED',
            credentialsValidatedAt: now,
            displayPhoneNumber:
              validated.displayPhoneNumber ?? input.phoneNumberId,
            phoneNumberId: input.phoneNumberId,
            phoneRegistrationStatus: 'PENDING',
            provider: 'META',
            registrationPinCiphertext: encryptedRegistrationPin.ciphertext,
            signupAttemptId: session.id,
            subscriptionStatus: 'NOT_CONFIGURED',
            tokenKeyVersion: access.keyVersion,
            verifyTokenCiphertext: internalVerify.ciphertext,
            verifyTokenHash: this.cipher.hashLookup(internalVerifyToken),
            wabaId: input.wabaId,
          },
          update: {
            accessTokenCiphertext: access.ciphertext,
            assetsStatus: 'VALIDATED',
            assetsValidatedAt: now,
            businessAccountName: validated.businessAccountName ?? null,
            callbackVerifiedAt: platformState?.callbackVerifiedAt ?? null,
            connectionStatus: 'PENDING',
            credentialsStatus: 'VALIDATED',
            credentialsValidatedAt: now,
            disconnectedAt: null,
            displayPhoneNumber:
              validated.displayPhoneNumber ?? input.phoneNumberId,
            lastErrorAt: null,
            lastErrorCode: null,
            phoneNumberId: input.phoneNumberId,
            phoneRegisteredAt: null,
            phoneRegistrationStatus: 'PENDING',
            registrationPinCiphertext: encryptedRegistrationPin.ciphertext,
            signupAttemptId: session.id,
            subscriptionStatus: 'NOT_CONFIGURED',
            subscriptionUpdatedAt: null,
            tokenKeyVersion: access.keyVersion,
            verifyTokenCiphertext: internalVerify.ciphertext,
            verifyTokenHash: this.cipher.hashLookup(internalVerifyToken),
            wabaId: input.wabaId,
          },
          where: { clinicId },
        });
        return {
          attemptId: session.id,
          connectionId: connection.id,
          phoneNumberId: input.phoneNumberId,
          registrationPin,
          wabaId: input.wabaId,
        };
      });
    } catch (error: unknown) {
      if (error instanceof ConflictException) throw error;
      if (this.isUniqueConflict(error)) {
        throw new ConflictException({
          code: 'WHATSAPP_CONNECTION_CONFLICT',
          message: 'That WhatsApp phone number is already assigned.',
        });
      }
      throw error;
    }

    try {
      await this.provider.registerPhoneNumber({
        accessToken,
        phoneNumberId: input.phoneNumberId,
        pin: staged.registrationPin,
      });
    } catch (error: unknown) {
      await this.recordSignupFailure(
        staged,
        'registration',
        this.providerErrorCode(error),
      );
      throw new ConflictException({
        code: 'WHATSAPP_PHONE_REGISTRATION_FAILED',
        message: 'Meta could not register this phone number for messaging.',
      });
    }
    const registeredAt = new Date();
    const registered = await this.database.client.whatsAppConnection.updateMany(
      {
        data: {
          phoneRegisteredAt: registeredAt,
          phoneRegistrationStatus: 'REGISTERED',
        },
        where: this.signupAttemptWhere(staged),
      },
    );
    this.assertActiveSignupAttempt(registered.count);

    try {
      await this.provider.subscribeBusinessAccount({
        accessToken,
        businessAccountId: input.wabaId,
      });
    } catch (error: unknown) {
      await this.recordSignupFailure(
        staged,
        'subscription',
        this.providerErrorCode(error),
      );
      throw new ConflictException({
        code: 'WHATSAPP_SUBSCRIPTION_FAILED',
        message: 'Meta could not subscribe this WABA to the provider app.',
      });
    }

    await this.database.client.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM whatsapp_connections WHERE id = ${staged.connectionId}::uuid FOR UPDATE`;
      const platformState = await transaction.whatsAppPlatformState.findUnique({
        where: { provider: 'META' },
      });
      const before = await transaction.whatsAppConnection.findFirst({
        where: this.signupAttemptWhere(staged),
      });
      if (before === null) {
        throw new ConflictException({
          code: 'EMBEDDED_SIGNUP_ATTEMPT_SUPERSEDED',
          message: 'A newer Embedded Signup attempt replaced this setup.',
        });
      }
      const callbackVerifiedAt =
        before.callbackVerifiedAt ?? platformState?.callbackVerifiedAt ?? null;
      const after = await transaction.whatsAppConnection.update({
        data: {
          ...(callbackVerifiedAt === null ? {} : { callbackVerifiedAt }),
          connectionStatus: callbackVerifiedAt ? 'CONNECTED' : 'PENDING',
          lastErrorAt: null,
          lastErrorCode: null,
          subscriptionStatus: 'SUBSCRIBED',
          subscriptionUpdatedAt: new Date(),
        },
        where: { id: staged.connectionId },
      });
      await this.audit.record(transaction, {
        action: 'WHATSAPP_EMBEDDED_SIGNUP_COMPLETED',
        actorUserId,
        after: {
          assetsStatus: after.assetsStatus,
          connectionStatus: after.connectionStatus,
          credentialsStatus: after.credentialsStatus,
          phoneNumberId: after.phoneNumberId,
          phoneRegistrationStatus: after.phoneRegistrationStatus,
          subscriptionStatus: after.subscriptionStatus,
          wabaId: after.wabaId,
        },
        before: {
          connectionStatus: before.connectionStatus,
          phoneNumberId: before.phoneNumberId,
          wabaId: before.wabaId,
        },
        clinicId,
        entityId: after.id,
        entityType: 'WHATSAPP_CONNECTION',
        requestId: currentRequestId(),
      });
    });
    return this.connections.get(clinicId);
  }

  private registrationPin(
    existing: {
      phoneNumberId: string;
      registrationPinCiphertext: string | null;
      tokenKeyVersion: number;
    } | null,
    phoneNumberId: string,
  ): string {
    if (
      existing?.phoneNumberId === phoneNumberId &&
      existing.registrationPinCiphertext !== null
    ) {
      const saved = this.cipher.decrypt(
        existing.registrationPinCiphertext,
        existing.tokenKeyVersion,
      );
      if (/^\d{6}$/.test(saved)) return saved;
      throw new ConflictException({
        code: 'WHATSAPP_REGISTRATION_PIN_INVALID',
        message: 'The saved phone registration credential cannot be used.',
      });
    }
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  private async recordSignupFailure(
    attempt: {
      attemptId: string;
      connectionId: string;
      phoneNumberId: string;
      wabaId: string;
    },
    step: 'registration' | 'subscription',
    code: string,
  ): Promise<void> {
    await this.database.client.whatsAppConnection.updateMany({
      data: {
        connectionStatus: 'ERROR',
        lastErrorAt: new Date(),
        lastErrorCode: code,
        ...(step === 'registration'
          ? { phoneRegistrationStatus: 'ERROR' as const }
          : {
              subscriptionStatus: 'ERROR' as const,
              subscriptionUpdatedAt: new Date(),
            }),
      },
      where: this.signupAttemptWhere(attempt),
    });
  }

  private signupAttemptWhere(attempt: {
    attemptId: string;
    connectionId: string;
    phoneNumberId: string;
    wabaId: string;
  }) {
    return {
      id: attempt.connectionId,
      phoneNumberId: attempt.phoneNumberId,
      signupAttemptId: attempt.attemptId,
      wabaId: attempt.wabaId,
    };
  }

  private assertActiveSignupAttempt(updatedCount: number): void {
    if (updatedCount === 1) return;
    throw new ConflictException({
      code: 'EMBEDDED_SIGNUP_ATTEMPT_SUPERSEDED',
      message: 'A newer Embedded Signup attempt replaced this setup.',
    });
  }

  private providerErrorCode(error: unknown): string {
    return error instanceof MessagingProviderError
      ? error.code
      : 'PROVIDER_TRANSIENT_FAILURE';
  }

  private assertBootstrapToken(supplied: string | undefined): void {
    const expected = this.config.get<string>('PLATFORM_BOOTSTRAP_TOKEN');
    const suppliedValue = supplied ?? '';
    if (
      expected === undefined ||
      expected.length < 32 ||
      suppliedValue.length !== expected.length ||
      !timingSafeEqual(Buffer.from(suppliedValue), Buffer.from(expected))
    ) {
      throw new UnauthorizedException({
        code: 'PLATFORM_BOOTSTRAP_DENIED',
        message: 'Platform bootstrap is not authorized.',
      });
    }
  }

  private async requireClinic(clinicId: string): Promise<void> {
    await this.database.client.clinic.findUniqueOrThrow({
      select: { id: true },
      where: { id: clinicId },
    });
  }

  private toPlatformClinic(clinic: {
    id: string;
    name: string;
    slug: string;
    status: string;
    timezone: string;
    currency: string;
    memberships: {
      user: {
        email: string | null;
        emailVerificationTokens: {
          deliveryAttemptedAt: Date | null;
          deliveryStatus: string;
        }[];
        status: string;
      };
    }[];
    whatsappConnections: { connectionStatus: string }[];
    businessWorkspace?: boolean;
    portfolioActivatedAt?: Date | null;
  }): PlatformClinic {
    const owner = clinic.memberships[0]?.user;
    const invitation = owner?.emailVerificationTokens[0];
    return platformClinicSchema.parse({
      id: clinic.id,
      name: clinic.name,
      portfolioWorkspace:
        clinic.portfolioActivatedAt != null ||
        clinic.businessWorkspace === true,
      ownerCount: clinic.memberships.length,
      ownerEmail: owner?.email ?? null,
      ownerStatus: owner?.status ?? null,
      invitationStatus: invitation?.deliveryStatus ?? null,
      invitationLastAttemptAt:
        invitation?.deliveryAttemptedAt?.toISOString() ?? null,
      slug: clinic.slug,
      status: clinic.status,
      timezone: clinic.timezone,
      currency: clinic.currency,
      whatsappStatus: clinic.whatsappConnections[0]?.connectionStatus ?? null,
    });
  }

  private requiredMetaSetting(name: string): string {
    const value = this.config.get<string>(name);
    if (value === undefined || value === '') {
      throw new ServiceUnavailableException({
        code: 'META_EMBEDDED_SIGNUP_NOT_CONFIGURED',
        message: 'Meta Embedded Signup is not configured for this platform.',
      });
    }
    return value;
  }

  private hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private isUniqueConflict(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'P2002'
    );
  }
}
