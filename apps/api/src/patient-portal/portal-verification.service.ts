import { randomUUID } from 'node:crypto';
import {
  createPortalVerificationCode,
  portalVerificationDigest,
  matchesPortalVerificationDigest,
} from '@clinic/security';

import { HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import {
  portalStepUpSchema,
  portalVerificationChallengeSchema,
  portalVerifyCodeSchema,
  type PortalStepUp,
  type PortalVerificationChallenge,
  type PortalVerifyCode,
} from '@clinic/contracts';

import { DatabaseService } from '../database/database.service.js';
import { CredentialCipher } from '../whatsapp/credentials/credential-cipher.js';
import { type OutboundMessageJobData } from '../whatsapp/outbound/outbound-message-queue.js';
import { OutboundMessageService } from '../whatsapp/outbound/outbound-message.service.js';
import {
  PORTAL_OTP_MAX_ATTEMPTS,
  PORTAL_OTP_MINUTES,
  PORTAL_STEP_UP_MINUTES,
} from './patient-portal.constants.js';
import {
  invalidPortalInput,
  portalVerificationInvalid,
  portalVerificationLimited,
  portalVerificationUnavailable,
} from './patient-portal.errors.js';
import { PortalSecurityService } from './portal-security.service.js';

interface MutationSecurityInput {
  contentType: string | undefined;
  csrfToken: string | undefined;
  origin: string | undefined;
  sessionToken: string | undefined;
}

@Injectable()
export class PortalVerificationService {
  private readonly languageCode: string | undefined;
  private readonly pepper: Buffer | undefined;
  private readonly templateName: string | undefined;

  constructor(
    private readonly database: DatabaseService,
    private readonly security: PortalSecurityService,
    private readonly outbound: OutboundMessageService,
    private readonly credentialCipher: CredentialCipher,
    config: ConfigService,
  ) {
    const encodedPepper = config.get<string>('PORTAL_OTP_PEPPER');
    const decoded =
      encodedPepper === undefined
        ? undefined
        : Buffer.from(encodedPepper, 'base64url');
    this.pepper = decoded?.length === 32 ? decoded : undefined;
    const templateName = config.get<string>('PORTAL_OTP_TEMPLATE_NAME');
    this.templateName =
      templateName !== undefined && /^[a-z0-9_]{1,512}$/.test(templateName)
        ? templateName
        : undefined;
    const languageCode =
      config.get<string>('PORTAL_OTP_TEMPLATE_LANGUAGE') ?? 'en_US';
    this.languageCode = /^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(languageCode)
      ? languageCode
      : undefined;
  }

  async requestCode(
    auth: MutationSecurityInput,
  ): Promise<PortalVerificationChallenge> {
    const configuration = this.configuration();
    const now = new Date();
    const challengeId = randomUUID();
    const code = createPortalVerificationCode();
    const expiresAt = new Date(now.getTime() + PORTAL_OTP_MINUTES * 60_000);
    let job: OutboundMessageJobData;
    let maskedDestination: string;
    try {
      const staged = await this.database.client.$transaction(
        async (transaction) => {
          const session = await this.security.authenticateMutation(
            transaction,
            { ...auth, requireStepUp: false },
          );
          await transaction.$queryRaw`
            SELECT id FROM appointment_portal_sessions
            WHERE id = ${session.id}::uuid FOR UPDATE
          `;
          const cooldownAfter = new Date(now.getTime() - 60_000);
          const windowAfter = new Date(now.getTime() - 15 * 60_000);
          const dayAfter = new Date(now.getTime() - 24 * 60 * 60_000);
          const [latest, sessionRequests, appointmentRequests] =
            await Promise.all([
              transaction.appointmentPortalVerificationChallenge.findFirst({
                orderBy: { createdAt: 'desc' },
                where: {
                  clinicId: session.clinicId,
                  portalSessionId: session.id,
                },
              }),
              transaction.appointmentPortalVerificationChallenge.count({
                where: {
                  clinicId: session.clinicId,
                  createdAt: { gte: windowAfter },
                  portalSessionId: session.id,
                },
              }),
              transaction.appointmentPortalVerificationChallenge.count({
                where: {
                  clinicId: session.clinicId,
                  createdAt: { gte: dayAfter },
                  portalSession: { appointmentId: session.appointmentId },
                },
              }),
            ]);
          if (
            (latest !== null && latest.createdAt > cooldownAfter) ||
            sessionRequests >= 3 ||
            appointmentRequests >= 5
          ) {
            return { limited: true as const };
          }
          const appointment = await transaction.appointment.findFirst({
            include: { patient: true },
            where: { clinicId: session.clinicId, id: session.appointmentId },
          });
          const connection = await transaction.whatsAppConnection.findFirst({
            where: {
              clinicId: session.clinicId,
              connectionStatus: 'CONNECTED',
            },
          });
          if (appointment === null || connection === null) {
            return { unavailable: true as const };
          }
          const conversation = await transaction.conversation.upsert({
            create: {
              clinicId: session.clinicId,
              patientId: appointment.patientId,
              whatsappPhoneNumberId: connection.phoneNumberId,
            },
            update: {},
            where: {
              clinicId_patientId_whatsappPhoneNumberId: {
                clinicId: session.clinicId,
                patientId: appointment.patientId,
                whatsappPhoneNumberId: connection.phoneNumberId,
              },
            },
          });
          const encrypted = this.credentialCipher.encrypt(code);
          const stagedJob = await this.outbound.stageMessage(transaction, {
            clinicId: session.clinicId,
            content: {
              encryptedCode: encrypted.ciphertext,
              keyVersion: encrypted.keyVersion,
              languageCode: configuration.languageCode,
              templateName: configuration.templateName,
              type: 'AUTHENTICATION_TEMPLATE',
            },
            conversationId: conversation.id,
            senderType: 'SYSTEM',
          });
          await transaction.appointmentPortalVerificationChallenge.create({
            data: {
              clinicId: session.clinicId,
              codeDigest: this.digest(challengeId, code),
              expiresAt,
              id: challengeId,
              messageId: stagedJob.messageId,
              portalSessionId: session.id,
            },
          });
          return {
            job: stagedJob,
            maskedDestination: this.mask(appointment.patient.whatsappE164),
          };
        },
      );
      if ('limited' in staged) throw portalVerificationLimited();
      if ('unavailable' in staged) throw portalVerificationUnavailable();
      job = staged.job;
      maskedDestination = staged.maskedDestination;
      await this.outbound.enqueueStaged(job);
    } catch (error: unknown) {
      if (error instanceof HttpException) throw error;
      throw portalVerificationUnavailable();
    }
    return portalVerificationChallengeSchema.parse({
      challengeId,
      expiresAt: expiresAt.toISOString(),
      maskedDestination,
    });
  }

  async verify(
    rawInput: PortalVerifyCode,
    auth: MutationSecurityInput,
  ): Promise<PortalStepUp> {
    const input = portalVerifyCodeSchema.safeParse(rawInput);
    if (!input.success) throw invalidPortalInput();
    this.configuration();
    const now = new Date();
    const result = await this.database.client.$transaction(
      async (transaction) => {
        const session = await this.security.authenticateMutation(transaction, {
          ...auth,
          requireStepUp: false,
        });
        await transaction.$queryRaw`
          SELECT id FROM appointment_portal_verification_challenges
          WHERE id = ${input.data.challengeId}::uuid
            AND clinic_id = ${session.clinicId}::uuid
            AND portal_session_id = ${session.id}::uuid
          FOR UPDATE
        `;
        const challenge =
          await transaction.appointmentPortalVerificationChallenge.findFirst({
            where: {
              clinicId: session.clinicId,
              id: input.data.challengeId,
              portalSessionId: session.id,
            },
          });
        if (challenge === null) return { verified: false as const };
        if (
          challenge.status !== 'PENDING' ||
          challenge.expiresAt <= now ||
          challenge.attempts >= PORTAL_OTP_MAX_ATTEMPTS
        ) {
          if (challenge.status === 'PENDING') {
            await transaction.appointmentPortalVerificationChallenge.update({
              data: {
                status: challenge.expiresAt <= now ? 'EXPIRED' : 'FAILED',
              },
              where: { id: challenge.id },
            });
          }
          return { verified: false as const };
        }
        const matches = this.matches(
          this.digest(challenge.id, input.data.code),
          challenge.codeDigest.trim(),
        );
        if (!matches) {
          const attempts = challenge.attempts + 1;
          await transaction.appointmentPortalVerificationChallenge.update({
            data: {
              attempts,
              ...(attempts >= PORTAL_OTP_MAX_ATTEMPTS
                ? { status: 'FAILED' }
                : {}),
            },
            where: { id: challenge.id },
          });
          return { verified: false as const };
        }
        await transaction.appointmentPortalVerificationChallenge.update({
          data: {
            attempts: { increment: 1 },
            status: 'VERIFIED',
            verifiedAt: now,
          },
          where: { id: challenge.id },
        });
        await transaction.appointmentPortalVerificationChallenge.updateMany({
          data: { status: 'FAILED' },
          where: {
            id: { not: challenge.id },
            portalSessionId: session.id,
            status: 'PENDING',
          },
        });
        await transaction.appointmentPortalSession.update({
          data: { stepUpVerifiedAt: now },
          where: { id: session.id },
        });
        return { verified: true as const };
      },
    );
    if (!result.verified) throw portalVerificationInvalid();
    return portalStepUpSchema.parse({
      stepUpExpiresAt: new Date(
        now.getTime() + PORTAL_STEP_UP_MINUTES * 60_000,
      ).toISOString(),
      verified: true,
    });
  }

  private configuration(): { languageCode: string; templateName: string } {
    if (
      this.pepper === undefined ||
      this.templateName === undefined ||
      this.languageCode === undefined
    ) {
      throw portalVerificationUnavailable();
    }
    return { languageCode: this.languageCode, templateName: this.templateName };
  }

  private digest(challengeId: string, code: string): string {
    if (this.pepper === undefined) throw portalVerificationUnavailable();
    return portalVerificationDigest(this.pepper, challengeId, code);
  }

  private matches(actual: string, expected: string): boolean {
    return matchesPortalVerificationDigest(actual, expected);
  }

  private mask(value: string): string {
    return `${'•'.repeat(Math.max(6, value.length - 4))}${value.slice(-4)}`;
  }
}
