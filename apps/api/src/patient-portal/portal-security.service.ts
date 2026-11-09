import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { portalCsrfSchema, type PortalCsrf } from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { DatabaseService } from '../database/database.service.js';
import {
  PORTAL_CSRF_MINUTES,
  PORTAL_STEP_UP_MINUTES,
} from './patient-portal.constants.js';
import {
  expiredPortalSession,
  invalidPortalSession,
  portalSecurityRequired,
  portalStepUpRequired,
} from './patient-portal.errors.js';
import {
  createPortalCredential,
  hashPortalCredential,
} from './portal-credential.js';
import { PortalSessionService } from './portal-session.service.js';

@Injectable()
export class PortalSecurityService {
  private readonly allowedOrigin: string;

  constructor(
    private readonly database: DatabaseService,
    private readonly sessions: PortalSessionService,
    config: ConfigService,
  ) {
    const configured =
      config.get<string>('PATIENT_PORTAL_BASE_URL') ??
      config.get<string>('ADMIN_BASE_URL') ??
      'http://localhost:3000';
    this.allowedOrigin = new URL(configured).origin;
  }

  createCsrf(
    sessionToken: string | undefined,
    origin: string | undefined,
  ): Promise<PortalCsrf> {
    return this.database.client.$transaction((transaction) =>
      this.issueCsrf(transaction, sessionToken, origin),
    );
  }

  authorizeMutation(input: {
    contentType: string | undefined;
    csrfToken: string | undefined;
    origin: string | undefined;
    requireStepUp: boolean;
    sessionToken: string | undefined;
  }): Promise<unknown> {
    return this.database.client.$transaction((transaction) =>
      this.authenticateMutation(transaction, input),
    );
  }

  private async issueCsrf(
    transaction: Prisma.TransactionClient,
    sessionToken: string | undefined,
    origin: string | undefined,
  ): Promise<PortalCsrf> {
    this.assertOrigin(origin);
    const authenticated = await this.sessions.requireActiveSession(
      transaction,
      sessionToken,
    );
    if (authenticated.status === 'EXPIRED') throw expiredPortalSession();
    if (authenticated.status === 'INVALID') throw invalidPortalSession();
    const csrfToken = createPortalCredential();
    const expiresAt = new Date(
      Math.min(
        authenticated.session.absoluteExpiresAt.getTime(),
        Date.now() + PORTAL_CSRF_MINUTES * 60_000,
      ),
    );
    await transaction.appointmentPortalSession.update({
      data: {
        csrfExpiresAt: expiresAt,
        csrfTokenHash: hashPortalCredential(csrfToken),
      },
      where: { id: authenticated.session.id },
    });
    return portalCsrfSchema.parse({
      csrfToken,
      expiresAt: expiresAt.toISOString(),
    });
  }

  async authenticateMutation(
    transaction: Prisma.TransactionClient,
    input: {
      contentType: string | undefined;
      csrfToken: string | undefined;
      origin: string | undefined;
      requireStepUp: boolean;
      sessionToken: string | undefined;
    },
  ) {
    this.assertOrigin(input.origin);
    if (input.contentType?.split(';', 1)[0]?.trim() !== 'application/json') {
      throw portalSecurityRequired();
    }
    const authenticated = await this.sessions.requireActiveSession(
      transaction,
      input.sessionToken,
    );
    if (authenticated.status === 'EXPIRED') throw expiredPortalSession();
    if (authenticated.status === 'INVALID') throw invalidPortalSession();
    const session = authenticated.session;
    if (
      input.csrfToken === undefined ||
      session.csrfTokenHash === null ||
      session.csrfExpiresAt === null ||
      session.csrfExpiresAt <= new Date() ||
      hashPortalCredential(input.csrfToken) !== session.csrfTokenHash.trim()
    ) {
      throw portalSecurityRequired();
    }
    if (
      input.requireStepUp &&
      (session.stepUpVerifiedAt === null ||
        session.stepUpVerifiedAt.getTime() + PORTAL_STEP_UP_MINUTES * 60_000 <=
          Date.now())
    ) {
      throw portalStepUpRequired();
    }
    return session;
  }

  assertOrigin(origin: string | undefined): void {
    if (origin !== this.allowedOrigin) throw portalSecurityRequired();
  }
}
