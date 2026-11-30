import { PortfolioTurnProcessorService } from './portfolio-turn-processor.service.js';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../database/database.service.js';
import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import { DurableTurnStore } from './durable-turn-store.js';
import {
  PORTFOLIO_TURN_GROUP_POLICY,
  TurnGroupInputError,
} from './grouping-policy.js';

@Injectable()
export class PortfolioTurnGroupingService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(PortfolioTurnGroupingService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private position: { createdAt: Date; messageId: string } | undefined;

  constructor(
    private readonly database: DatabaseService,
    private readonly config: ConfigService,
    private readonly processor: PortfolioTurnProcessorService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.config.get<string>('QUEUE_WORKERS_ENABLED') !== 'true') return;
    const tick = () => {
      void this.reconcile().catch(() => {
        this.logger.error({ event: 'PORTFOLIO_TURN_GROUPING_FAILED' });
      });
    };
    this.timer = setInterval(tick, 1000);
    this.timer.unref();
    tick();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async reconcile(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const rows = await this.database.client.portfolioTurnAdmission.findMany({
        where: {
          engineVersion: 2,
          AND: [
            {
              OR: [
                { state: 'PENDING', turnId: null },
                {
                  state: 'ASSIGNED',
                  turn: { status: { in: ['PENDING', 'CLAIMED'] } },
                },
              ],
            },
          ],
          conversation: {
            mode: 'BOT',
            patient: { deletedAt: null },
            clinic: {
              status: 'ACTIVE',
              deletedAt: null,
              portfolioActivatedAt: { not: null },
              portfolioAutomationRuntime: { engineVersion: 2, phase: 'ACTIVE' },
            },
          },
          ...(this.position
            ? {
                OR: [
                  { createdAt: { gt: this.position.createdAt } },
                  {
                    createdAt: this.position.createdAt,
                    messageId: { gt: this.position.messageId },
                  },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: 'asc' }, { messageId: 'asc' }],
        take: 100,
        select: {
          clinicId: true,
          conversationId: true,
          contactId: true,
          messageId: true,
          createdAt: true,
        },
      });
      const last = rows.at(-1);
      this.position =
        rows.length === 100 && last
          ? { createdAt: last.createdAt, messageId: last.messageId }
          : undefined;
      const lanes = new Set<string>();
      const uniqueRows = rows.filter((row) => {
        const key = `${row.clinicId}/${row.conversationId}`;
        if (lanes.has(key)) return false;
        lanes.add(key);
        return true;
      });
      const store = new DurableTurnStore(this.database.client);
      // Bounded worker pool; one slow lane must not serialize other lanes.
      // PostgreSQL claims remain the cross-process authority.
      let cursor = 0;
      const processLane = async (row: (typeof rows)[number]) => {
        try {
          await withTenantTransaction(
            this.database.client,
            row.clinicId,
            (tx) =>
              store.stageAdmittedGroupInTransaction(
                tx,
                {
                  clinicId: row.clinicId,
                  conversationId: row.conversationId,
                  contactId: row.contactId,
                },
                PORTFOLIO_TURN_GROUP_POLICY,
              ),
          );
          await this.processor.processNext({
            clinicId: row.clinicId,
            conversationId: row.conversationId,
            contactId: row.contactId,
          });
        } catch (error: unknown) {
          this.logger.warn({
            event: 'PORTFOLIO_TURN_GROUPING_RETRY_PENDING',
            clinicId: row.clinicId,
            conversationId: row.conversationId,
            ...(error instanceof TurnGroupInputError
              ? { grouping: error.diagnostic }
              : {}),
          });
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(5, uniqueRows.length) }, async () => {
          while (cursor < uniqueRows.length) {
            const row = uniqueRows[cursor++];
            if (row) await processLane(row);
          }
        }),
      );
    } finally {
      this.running = false;
    }
  }
}
