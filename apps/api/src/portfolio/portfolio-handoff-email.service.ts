import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@clinic/database';
import { DatabaseService } from '../database/database.service.js';
import { MailService } from '../mail/mail.service.js';

const verifiedOwner = {
  role: 'OWNER',
  status: 'ACTIVE',
  user: {
    status: 'ACTIVE',
    email: { not: null },
    emailVerifiedAt: { not: null },
  },
} satisfies Prisma.ClinicUserWhereInput;

@Injectable()
export class PortfolioHandoffEmailService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(PortfolioHandoffEmailService.name);
  private interval?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  onApplicationBootstrap(): void {
    const enabled = this.config.get<string>('QUEUE_WORKERS_ENABLED');
    if (
      enabled === 'false' ||
      (enabled === undefined &&
        this.config.get<string>('NODE_ENV') === 'test') ||
      this.config.get<string>('MAIL_PROVIDER') !== 'resend' ||
      !this.config.get<string>('MAIL_API_KEY')?.trim() ||
      !this.config.get<string>('MAIL_FROM')?.trim()
    )
      return;
    void this.reconcile();
    this.interval = setInterval(() => void this.reconcile(), 30_000).unref();
  }

  onApplicationShutdown(): void {
    if (this.interval) clearInterval(this.interval);
  }

  async reconcile(now = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const pending = {
        mode: 'HUMAN',
        status: 'OPEN',
        takenOverAt: null,
        // Older persisted handoffs may not have a reason; they must not be
        // silently excluded from owner notifications.
        // Email retries must not silently expire after one hour. Old
        // unresolved handoffs remain actionable while within the bounded
        // recovery window; the existing opt-in, claim and dedup guards apply.
        handoffRequestedAt: {
          gt: new Date(now.getTime() - 7 * 24 * 60 * 60_000),
          lte: now,
        },
        handoffNotifiedAt: null,
        OR: [
          { handoffEmailAttemptAt: null },
          {
            handoffEmailAttemptAt: {
              lte: new Date(now.getTime() - 5 * 60_000),
            },
          },
        ],
        patient: { deletedAt: null },
        clinic: {
          status: 'ACTIVE',
          deletedAt: null,
          portfolioActivatedAt: { not: null },
          portfolioAssistant: { handoffEmailEnabled: true },
          memberships: { some: verifiedOwner },
        },
      } satisfies Prisma.ConversationWhereInput;
      const conversations = await this.database.client.conversation.findMany({
        where: pending,
        orderBy: [
          { handoffEmailAttemptAt: { sort: 'asc', nulls: 'first' } },
          { handoffRequestedAt: 'asc' },
          { id: 'asc' },
        ],
        take: 20,
        select: {
          id: true,
          clinicId: true,
          automationRevision: true,
          handoffRequestedAt: true,
          clinic: {
            select: {
              memberships: {
                where: verifiedOwner,
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                take: 1,
                select: { userId: true, user: { select: { email: true } } },
              },
            },
          },
        },
      });
      for (const conversation of conversations) {
        const owner = conversation.clinic.memberships[0];
        const email = owner?.user.email;
        const requestedAt = conversation.handoffRequestedAt;
        if (!owner || !email || !requestedAt) continue;
        const handoff = {
          id: conversation.id,
          clinicId: conversation.clinicId,
          automationRevision: conversation.automationRevision,
          handoffRequestedAt: requestedAt,
        };
        const claim = await this.database.client.conversation.updateMany({
          where: {
            AND: [
              pending,
              handoff,
              {
                clinic: {
                  memberships: {
                    some: {
                      ...verifiedOwner,
                      userId: owner.userId,
                      user: { ...verifiedOwner.user, email },
                    },
                  },
                },
              },
            ],
          },
          data: { handoffEmailAttemptAt: now },
        });
        if (claim.count !== 1) continue;
        try {
          await this.mail.sendHandoffAlert(
            email,
            `business-handoff/${handoff.id}/${String(handoff.automationRevision)}/${String(requestedAt.getTime())}`,
          );
          await this.database.client.conversation.updateMany({
            where: { ...handoff, handoffEmailAttemptAt: now },
            data: { handoffNotifiedAt: new Date() },
          });
        } catch {
          this.logger.warn('Owner handoff email could not be confirmed.');
        }
      }
    } catch {
      this.logger.warn('Owner handoff email reconciliation failed.');
    } finally {
      this.running = false;
    }
  }
}
