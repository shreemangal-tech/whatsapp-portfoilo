import { createHash, randomBytes } from 'node:crypto';

import { ConflictException, Injectable, Logger } from '@nestjs/common';

import {
  forgotPasswordResponseSchema,
  resetPasswordResponseSchema,
  type ForgotPasswordResponse,
  type ResetPasswordResponse,
} from '@clinic/contracts';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import { MailService } from '../mail/mail.service.js';
import { PasswordHasher } from './password-hasher.service.js';

const RESET_TTL_MS = 60 * 60 * 1_000;
const GENERIC_REQUEST_MESSAGE =
  'If an eligible account exists, a reset link has been sent.';

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly hasher: PasswordHasher,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  async request(email: string): Promise<ForgotPasswordResponse> {
    const owner = await this.database.client.user.findFirst({
      select: { email: true, id: true, name: true },
      where: {
        email: email.trim().toLowerCase(),
        status: 'ACTIVE',
        OR: [
          // Bootstrap Platform Owners prove mailbox control using the one-time reset link.
          { platformRole: 'PLATFORM_OWNER' },
          {
            emailVerifiedAt: { not: null },
            businessSignupAt: { not: null },
            memberships: { none: {} },
          },
          {
            emailVerifiedAt: { not: null },
            memberships: { some: { role: 'OWNER', status: 'ACTIVE' } },
          },
        ],
      },
    });
    if (owner?.email) {
      await this.issue({ email: owner.email, id: owner.id, name: owner.name });
    }
    return forgotPasswordResponseSchema.parse({
      message: GENERIC_REQUEST_MESSAGE,
    });
  }

  async reset(token: string, password: string): Promise<ResetPasswordResponse> {
    const passwordHash = await this.hasher.hash(password);
    const now = new Date();
    const tokenHash = this.hash(token);
    const reset = await this.database.client.$transaction(
      async (transaction) => {
        const record = await transaction.passwordResetToken.findUnique({
          include: {
            user: {
              include: {
                memberships: {
                  select: { clinicId: true },
                  where: { role: 'OWNER', status: 'ACTIVE' },
                },
              },
            },
          },
          where: { tokenHash },
        });
        if (record === null) return false;
        if (
          record.usedAt !== null ||
          record.expiresAt <= now ||
          record.user.status !== 'ACTIVE' ||
          record.user.email === null ||
          (record.user.platformRole !== 'PLATFORM_OWNER' &&
            record.user.emailVerifiedAt === null) ||
          (record.user.platformRole !== 'PLATFORM_OWNER' &&
            record.user.memberships.length === 0 &&
            !record.user.businessSignupAt)
        ) {
          return false;
        }
        const claimed = await transaction.passwordResetToken.updateMany({
          data: { usedAt: now },
          where: { expiresAt: { gt: now }, id: record.id, usedAt: null },
        });
        if (claimed.count !== 1) return false;
        await transaction.user.update({
          data: {
            mustChangePassword: false,
            passwordHash,
            ...(record.user.platformRole === 'PLATFORM_OWNER' &&
            record.user.emailVerifiedAt === null
              ? { emailVerifiedAt: now }
              : {}),
          },
          where: { id: record.userId },
        });
        await transaction.passwordResetToken.updateMany({
          data: { usedAt: now },
          where: { userId: record.userId, usedAt: null },
        });
        await transaction.authSession.updateMany({
          data: { revokedAt: now },
          where: { revokedAt: null, userId: record.userId },
        });
        for (const membership of record.user.memberships.length
          ? record.user.memberships
          : [undefined]) {
          await this.audit.record(transaction, {
            action:
              record.user.platformRole === 'PLATFORM_OWNER'
                ? 'PLATFORM_OWNER_PASSWORD_RESET'
                : 'OWNER_PASSWORD_RESET',
            actorUserId: record.userId,
            after: { activeSessionsRevoked: true, passwordChanged: true },
            before: { activeSessionsRevoked: false, passwordChanged: false },
            ...(membership ? { clinicId: membership.clinicId } : {}),
            entityId: record.userId,
            entityType: 'USER',
            requestId: currentRequestId(),
          });
        }
        return true;
      },
    );
    if (!reset) {
      throw new ConflictException({
        code: 'PASSWORD_RESET_INVALID',
        message: 'The password reset link is invalid or expired.',
      });
    }
    return resetPasswordResponseSchema.parse({
      message: 'Your password has been reset. Sign in with your new password.',
    });
  }

  private async issue(owner: {
    email: string;
    id: string;
    name: string;
  }): Promise<void> {
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    const record = await this.database.client.$transaction(
      async (transaction) => {
        await transaction.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${owner.id}::uuid FOR UPDATE`;
        await transaction.passwordResetToken.updateMany({
          data: { usedAt: now },
          where: { userId: owner.id, usedAt: null },
        });
        return transaction.passwordResetToken.create({
          data: {
            expiresAt: new Date(now.getTime() + RESET_TTL_MS),
            tokenHash: this.hash(token),
            userId: owner.id,
          },
        });
      },
    );
    try {
      await this.mail.sendPasswordReset({
        email: owner.email,
        idempotencyKey: `password-reset-${record.id}`,
        name: owner.name,
        token,
      });
    } catch {
      this.logger.error('Password reset email delivery failed.', {
        userId: owner.id,
      });
    }
  }

  private hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
}
