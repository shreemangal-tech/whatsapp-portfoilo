import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

import {
  authResponseSchema,
  authenticatedUserSchema,
  type AuthenticatedUser,
  type ChangePasswordResponse,
} from '@clinic/contracts';
import { MembershipStatus, UserStatus, type Prisma } from '@clinic/database';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import {
  ACCESS_TOKEN_TTL_DEFAULT_SECONDS,
  REFRESH_TOKEN_TTL_DEFAULT_DAYS,
} from './auth.constants.js';
import {
  authenticationFailed,
  passwordChangeNotRequired,
  passwordMustDiffer,
} from './auth.errors.js';
import type {
  AccessTokenClaims,
  AuthenticatedAccess,
  AuthResult,
} from './auth.types.js';
import { PasswordHasher } from './password-hasher.service.js';

@Injectable()
export class AuthService {
  private readonly accessTtlSeconds: number;
  private readonly dummyPasswordHash: Promise<string>;
  private readonly refreshTtlDays: number;
  private readonly jwtSecret: string;
  private readonly previousJwtSecret: string | undefined;

  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
    private readonly hasher: PasswordHasher,
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    this.jwtSecret = config.getOrThrow<string>('AUTH_SECRET');
    if (this.jwtSecret.length < 32)
      throw new Error('AUTH_SECRET must be at least 32 characters.');
    this.previousJwtSecret =
      config.get<string>('AUTH_SECRET_PREVIOUS') ?? undefined;
    if (this.previousJwtSecret && this.previousJwtSecret.length < 32)
      throw new Error('AUTH_SECRET_PREVIOUS must be at least 32 characters.');
    this.accessTtlSeconds = this.positiveInteger(
      config.get<string>('ACCESS_TOKEN_TTL_SECONDS'),
      ACCESS_TOKEN_TTL_DEFAULT_SECONDS,
    );
    this.refreshTtlDays = this.positiveInteger(
      config.get<string>('REFRESH_TOKEN_TTL_DAYS'),
      REFRESH_TOKEN_TTL_DEFAULT_DAYS,
    );
    this.dummyPasswordHash = this.hasher.hash(this.createSecret());
  }

  async login(identifier: string, password: string): Promise<AuthResult> {
    const normalizedIdentifier = identifier.trim().toLowerCase();
    const matches = await this.database.client.user.findMany({
      include: {
        memberships: { select: { role: true, status: true } },
      },
      take: 2,
      where: {
        OR: [
          { email: normalizedIdentifier },
          { loginId: normalizedIdentifier },
        ],
      },
    });
    const user = matches.length === 1 ? matches[0] : undefined;
    const passwordMatches = await this.hasher.verifySafely(
      user?.passwordHash ?? (await this.dummyPasswordHash),
      password,
    );
    if (
      user?.status !== UserStatus.ACTIVE ||
      this.isUnverifiedOwner(user) ||
      !this.hasLoginAccess(user) ||
      !passwordMatches
    ) {
      throw authenticationFailed();
    }

    const refreshSecret = this.createSecret();
    const refreshExpiresAt = this.refreshExpiry();
    const session = await this.database.client.$transaction(
      async (transaction: Prisma.TransactionClient) => {
        await transaction.user.update({
          data: { lastLoginAt: new Date() },
          where: { id: user.id },
        });
        return transaction.authSession.create({
          data: {
            expiresAt: refreshExpiresAt,
            refreshTokenHash: this.hashSecret(refreshSecret),
            userId: user.id,
          },
        });
      },
    );
    return this.buildResult(session.id, refreshSecret, refreshExpiresAt, user);
  }

  async refresh(refreshToken: string | undefined): Promise<AuthResult> {
    const parsed = this.parseRefreshToken(refreshToken);
    const currentHash = this.hashSecret(parsed.secret);
    const replacementSecret = this.createSecret();
    const replacementHash = this.hashSecret(replacementSecret);
    const now = new Date();

    const session = await this.database.client.$transaction(
      async (transaction: Prisma.TransactionClient) => {
        // Serialize rotations for the same session. Only a known spent hash
        // can revoke a session; an arbitrary invalid token cannot.
        await transaction.$queryRaw`SELECT id FROM auth_sessions WHERE id = ${parsed.sessionId}::uuid FOR UPDATE`;
        const existing = await transaction.authSession.findFirst({
          include: {
            user: {
              include: {
                memberships: { select: { role: true, status: true } },
              },
            },
          },
          where: {
            expiresAt: { gt: now },
            id: parsed.sessionId,
            revokedAt: null,
            user: { status: UserStatus.ACTIVE },
          },
        });
        if (
          existing === null ||
          this.isUnverifiedOwner(existing.user) ||
          !this.hasLoginAccess(existing.user)
        ) {
          return null;
        }
        if (!this.hashesMatch(existing.refreshTokenHash, currentHash)) {
          const spent = await transaction.authRefreshTokenRotation.findUnique({
            where: {
              sessionId_tokenHash: {
                sessionId: existing.id,
                tokenHash: currentHash,
              },
            },
          });
          if (spent) {
            await transaction.authSession.updateMany({
              where: { id: existing.id, revokedAt: null },
              data: { revokedAt: now },
            });
          }
          // Return, rather than throw inside this transaction, so revocation commits.
          return null;
        }
        const updated = await transaction.authSession.updateMany({
          data: { lastUsedAt: now, refreshTokenHash: replacementHash },
          where: {
            id: existing.id,
            refreshTokenHash: currentHash,
            revokedAt: null,
          },
        });
        if (updated.count !== 1) throw authenticationFailed();
        await transaction.authRefreshTokenRotation.create({
          data: { sessionId: existing.id, tokenHash: currentHash },
        });
        return existing;
      },
    );

    if (!session) throw authenticationFailed();
    return this.buildResult(
      session.id,
      replacementSecret,
      session.expiresAt,
      session.user,
    );
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (refreshToken === undefined) return;
    try {
      const parsed = this.parseRefreshToken(refreshToken);
      await this.database.client.authSession.updateMany({
        data: { revokedAt: new Date() },
        where: {
          id: parsed.sessionId,
          refreshTokenHash: this.hashSecret(parsed.secret),
        },
      });
    } catch {
      // Logout is intentionally idempotent and never reveals token validity.
    }
  }

  async authenticateAccessToken(token: string): Promise<AuthenticatedUser> {
    return (await this.authenticateAccessSession(token)).user;
  }

  async authenticateAccessSession(token: string): Promise<AuthenticatedAccess> {
    let untrustedClaims: unknown;
    try {
      untrustedClaims = await this.jwt.verifyAsync<Record<string, unknown>>(
        token,
        { secret: this.jwtSecret },
      );
    } catch {
      if (!this.previousJwtSecret) throw authenticationFailed();
      try {
        untrustedClaims = await this.jwt.verifyAsync<Record<string, unknown>>(
          token,
          { secret: this.previousJwtSecret },
        );
      } catch {
        throw authenticationFailed();
      }
    }
    if (!this.isAccessTokenClaims(untrustedClaims))
      throw authenticationFailed();
    const claims = untrustedClaims;
    const session = await this.database.client.authSession.findFirst({
      include: {
        user: {
          include: {
            memberships: { select: { role: true, status: true } },
          },
        },
      },
      where: {
        expiresAt: { gt: new Date() },
        id: claims.sid,
        revokedAt: null,
        userId: claims.sub,
        user: { status: UserStatus.ACTIVE },
      },
    });
    if (
      session === null ||
      this.isUnverifiedOwner(session.user) ||
      !this.hasLoginAccess(session.user)
    ) {
      throw authenticationFailed();
    }
    return {
      sessionId: session.id,
      user: authenticatedUserSchema.parse(session.user),
    };
  }

  async changeRequiredPassword(
    userId: string,
    currentSessionId: string,
    password: string,
  ): Promise<ChangePasswordResponse> {
    const passwordHash = await this.hasher.hash(password);
    await this.database.client.$transaction(async (transaction) => {
      await transaction.$queryRaw`
        SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE
      `;
      const user = await transaction.user.findUnique({
        include: {
          memberships: {
            select: { clinicId: true, role: true, status: true },
          },
        },
        where: { id: userId },
      });
      if (user?.status !== UserStatus.ACTIVE) throw authenticationFailed();
      if (!user.mustChangePassword) throw passwordChangeNotRequired();
      if (await this.hasher.verifySafely(user.passwordHash ?? '', password)) {
        throw passwordMustDiffer();
      }
      await transaction.user.update({
        data: { mustChangePassword: false, passwordHash },
        where: { id: userId },
      });
      await transaction.authSession.updateMany({
        data: { revokedAt: new Date() },
        where: {
          id: { not: currentSessionId },
          revokedAt: null,
          userId,
        },
      });
      for (const membership of user.memberships) {
        if (membership.status !== MembershipStatus.ACTIVE) continue;
        await this.audit.record(transaction, {
          action: 'STAFF_PASSWORD_CHANGED',
          actorUserId: userId,
          after: { mustChangePassword: false },
          before: { mustChangePassword: true },
          clinicId: membership.clinicId,
          entityId: userId,
          entityType: 'USER',
          requestId: currentRequestId(),
        });
      }
    });
    return { message: 'Password changed successfully.' };
  }

  private async buildResult(
    sessionId: string,
    refreshSecret: string,
    refreshExpiresAt: Date,
    user: {
      id: string;
      email: string | null;
      loginId: string | null;
      mustChangePassword: boolean;
      name: string;
      platformRole: 'PLATFORM_OWNER' | null;
    },
  ): Promise<AuthResult> {
    const accessToken = await this.jwt.signAsync(
      {
        jti: randomUUID(),
        sid: sessionId,
        sub: user.id,
        typ: 'access',
      } satisfies AccessTokenClaims,
      { expiresIn: this.accessTtlSeconds, secret: this.jwtSecret },
    );
    const publicResult = authResponseSchema.parse({
      accessToken,
      expiresInSeconds: this.accessTtlSeconds,
      user,
    });
    return {
      ...publicResult,
      refreshExpiresAt,
      refreshToken: `${sessionId}.${refreshSecret}`,
    };
  }

  private parseRefreshToken(value: string | undefined): {
    sessionId: string;
    secret: string;
  } {
    const [sessionId, secret, extra] = value?.split('.') ?? [];
    if (
      sessionId === undefined ||
      secret === undefined ||
      extra !== undefined ||
      !this.isUuid(sessionId) ||
      secret.length < 32
    ) {
      throw authenticationFailed();
    }
    return { secret, sessionId };
  }

  private createSecret(): string {
    return randomBytes(32).toString('base64url');
  }

  private isUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    );
  }

  private isAccessTokenClaims(value: unknown): value is AccessTokenClaims {
    if (typeof value !== 'object' || value === null) return false;
    const claims = value as Record<string, unknown>;
    return (
      claims.typ === 'access' &&
      typeof claims.sub === 'string' &&
      typeof claims.sid === 'string' &&
      typeof claims.jti === 'string'
    );
  }

  private hashSecret(secret: string): string {
    return createHash('sha256').update(secret).digest('hex');
  }

  private isUnverifiedOwner(user: {
    emailVerifiedAt: Date | null;
    businessSignupAt?: Date | null;
    memberships: { role: string; status: string }[];
  }): boolean {
    return (
      user.emailVerifiedAt === null &&
      (user.businessSignupAt != null ||
        user.memberships.some(
          (membership) =>
            membership.role === 'OWNER' && membership.status === 'ACTIVE',
        ))
    );
  }

  private hasLoginAccess(user: {
    businessSignupAt?: Date | null;
    memberships: { status: string }[];
    platformRole: string | null;
  }): boolean {
    return (
      user.platformRole !== null ||
      (user.businessSignupAt != null && user.memberships.length === 0) ||
      user.memberships.some(
        (membership) => membership.status === MembershipStatus.ACTIVE,
      )
    );
  }

  private hashesMatch(left: string, right: string): boolean {
    return (
      left.length === right.length &&
      timingSafeEqual(Buffer.from(left), Buffer.from(right))
    );
  }

  private refreshExpiry(): Date {
    return new Date(Date.now() + this.refreshTtlDays * 24 * 60 * 60 * 1_000);
  }

  private positiveInteger(value: string | undefined, fallback: number): number {
    if (value === undefined) return fallback;
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed <= 0)
      throw new Error('Token TTL must be positive.');
    return parsed;
  }
}
