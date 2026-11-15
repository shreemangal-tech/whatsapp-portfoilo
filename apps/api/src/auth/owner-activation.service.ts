import { createHash, randomBytes } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';

import {
  businessSignupSchema,
  ownerActivationConfirmResponseSchema,
  ownerActivationRequestResponseSchema,
  type OwnerActivationConfirmResponse,
  type OwnerActivationRequestResponse,
} from '@clinic/contracts';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import { MailDeliveryError } from '../mail/mail-provider.js';
import { MailService } from '../mail/mail.service.js';
import { PasswordHasher } from './password-hasher.service.js';

const ACTIVATION_TTL_MS = 24 * 60 * 60 * 1_000;
const DUPLICATE_DELIVERY_WINDOW_MS = 60 * 1_000;
const GENERIC_REQUEST_MESSAGE =
  'If the account is eligible, we will attempt to email an activation link. If it does not arrive, use Resend activation or try again later.';

@Injectable()
export class OwnerActivationService {
  private readonly logger = new Logger(OwnerActivationService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly hasher: PasswordHasher,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  async register(raw: unknown): Promise<OwnerActivationRequestResponse> {
    const parsed = businessSignupSchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException('Enter a valid name and email address.');
    const { email, name } = parsed.data;
    const owner = await this.database.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'business-signup:' + email}, 0))::text`;
      const existing = await tx.user.findFirst({
        where: { OR: [{ email }, { loginId: email }] },
        select: { id: true, status: true, businessSignupAt: true },
      });
      if (existing) {
        return existing.status === 'PENDING_VERIFICATION' &&
          existing.businessSignupAt
          ? existing
          : null;
      }
      // A simultaneous provider invitation can claim the same email. The
      // unique constraint preserves one account and no signup data overwrites it.
      const [created] = await tx.user.createManyAndReturn({
        data: {
          email,
          name,
          status: 'PENDING_VERIFICATION',
          businessSignupAt: new Date(),
        },
        select: { id: true },
        skipDuplicates: true,
      });
      return created ?? null;
    });
    if (owner) {
      // The delivery outcome is persisted by issueForOwner, including FAILED.
      // Never reveal account existence or delivery outcome to an anonymous caller.
      await this.issueForOwner(owner.id);
    }
    return ownerActivationRequestResponseSchema.parse({
      message:
        'If the account is eligible, we will attempt to email a verification link. If it does not arrive, use Resend activation or try again later.',
    });
  }

  async request(email: string): Promise<OwnerActivationRequestResponse> {
    const owner = await this.database.client.user.findFirst({
      select: { id: true },
      where: {
        email: email.trim().toLowerCase(),
        status: 'PENDING_VERIFICATION',
        OR: [
          { businessSignupAt: { not: null } },
          { memberships: { some: { role: 'OWNER', status: 'ACTIVE' } } },
        ],
      },
    });
    if (owner !== null) await this.issueForOwner(owner.id);
    return ownerActivationRequestResponseSchema.parse({
      message: GENERIC_REQUEST_MESSAGE,
    });
  }

  async issueForOwner(userId: string): Promise<{
    attemptedAt: Date | null;
    status: 'FAILED' | 'PENDING' | 'SENT';
  }> {
    const owner = await this.database.client.user.findFirst({
      select: {
        email: true,
        businessSignupAt: true,
        id: true,
        name: true,
        memberships: {
          select: { clinic: { select: { name: true } } },
          take: 1,
          where: { role: 'OWNER', status: 'ACTIVE' },
        },
      },
      where: { id: userId, status: 'PENDING_VERIFICATION' },
    });
    const membership = owner?.memberships[0];
    if (!owner?.email || (!membership && !owner.businessSignupAt)) {
      return { attemptedAt: null, status: 'FAILED' };
    }
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    const prepared = await this.database.client.$transaction(
      async (transaction) => {
        await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'owner-activation:' + owner.id}, 0))::text`;
        const duplicate = await transaction.emailVerificationToken.findFirst({
          orderBy: { createdAt: 'desc' },
          where: {
            createdAt: {
              gte: new Date(now.getTime() - DUPLICATE_DELIVERY_WINDOW_MS),
            },
            deliveryStatus: { in: ['PENDING', 'SENT'] },
            expiresAt: { gt: now },
            usedAt: null,
            userId: owner.id,
          },
        });
        if (duplicate !== null) {
          return { duplicate, record: null };
        }
        await transaction.emailVerificationToken.updateMany({
          data: { usedAt: now },
          where: { userId: owner.id, usedAt: null },
        });
        const record = await transaction.emailVerificationToken.create({
          data: {
            expiresAt: new Date(now.getTime() + ACTIVATION_TTL_MS),
            tokenHash: this.hash(token),
            userId: owner.id,
          },
        });
        return { duplicate: null, record };
      },
    );
    if (prepared.duplicate !== null) {
      return {
        attemptedAt: prepared.duplicate.deliveryAttemptedAt,
        status: prepared.duplicate.deliveryStatus,
      };
    }
    const record = prepared.record;
    try {
      await this.mail.sendOwnerActivation({
        ...(membership ? { clinicName: membership.clinic.name } : {}),
        email: owner.email,
        idempotencyKey: `owner-activation-${record.id}`,
        name: owner.name,
        token,
      });
      const attemptedAt = new Date();
      await this.database.client.emailVerificationToken.update({
        data: {
          deliveryAttemptedAt: attemptedAt,
          deliveryFailureCode: null,
          deliveryStatus: 'SENT',
        },
        where: { id: record.id },
      });
      return { attemptedAt, status: 'SENT' };
    } catch (error: unknown) {
      const attemptedAt = new Date();
      const failureCode =
        error instanceof MailDeliveryError
          ? error.code
          : 'MAIL_DELIVERY_FAILED';
      await this.database.client.emailVerificationToken.update({
        data: {
          deliveryAttemptedAt: attemptedAt,
          deliveryFailureCode: failureCode,
          deliveryStatus: 'FAILED',
        },
        where: { id: record.id },
      });
      this.logger.error('Owner activation email delivery failed.', {
        failureCode,
        providerStatus:
          error instanceof MailDeliveryError ? error.providerStatus : null,
        userId: owner.id,
      });
      return { attemptedAt, status: 'FAILED' };
    }
  }

  async confirm(
    token: string,
    password: string,
  ): Promise<OwnerActivationConfirmResponse> {
    const passwordHash = await this.hasher.hash(password);
    const now = new Date();
    const tokenHash = this.hash(token);
    const activated = await this.database.client.$transaction(
      async (transaction) => {
        const record = await transaction.emailVerificationToken.findUnique({
          include: {
            user: {
              include: {
                memberships: {
                  select: { clinicId: true },
                  take: 1,
                  where: { role: 'OWNER', status: 'ACTIVE' },
                },
              },
            },
          },
          where: { tokenHash },
        });
        if (record === null) return false;
        const membership = record.user.memberships[0];
        if (
          record.usedAt !== null ||
          record.expiresAt <= now ||
          record.user.status !== 'PENDING_VERIFICATION' ||
          record.user.email === null ||
          (membership === undefined && !record.user.businessSignupAt)
        ) {
          return false;
        }
        const claimed = await transaction.emailVerificationToken.updateMany({
          data: { usedAt: now },
          where: { expiresAt: { gt: now }, id: record.id, usedAt: null },
        });
        if (claimed.count !== 1) return false;
        await transaction.user.update({
          data: {
            emailVerifiedAt: now,
            mustChangePassword: false,
            passwordHash,
            status: 'ACTIVE',
          },
          where: { id: record.userId },
        });
        await this.audit.record(transaction, {
          action: 'OWNER_ACCOUNT_ACTIVATED',
          actorUserId: record.userId,
          after: { emailVerified: true, status: 'ACTIVE' },
          before: { emailVerified: false, status: 'PENDING_VERIFICATION' },
          ...(membership ? { clinicId: membership.clinicId } : {}),
          entityId: record.userId,
          entityType: 'USER',
          requestId: currentRequestId(),
        });
        return true;
      },
    );
    if (!activated) {
      throw new ConflictException({
        code: 'OWNER_ACTIVATION_INVALID',
        message: 'The activation link is invalid or expired.',
      });
    }
    return ownerActivationConfirmResponseSchema.parse({
      message: 'Your owner account is active. You can now sign in.',
    });
  }

  private hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
}
