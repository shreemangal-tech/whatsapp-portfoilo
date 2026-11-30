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
  private wakeTimer: ReturnType<typeof setTimeout> | undefined;
  private wakeAt = 0;
  private wakePending = false;
  private shuttingDown = false;
  private position: { createdAt: Date; messageId: string } | undefined;

  constructor(
    private readonly database: DatabaseService,
    private readonly config: ConfigService,
    private readonly processor: PortfolioTurnProcessorService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.config.get<string>('QUEUE_WORKERS_ENABLED') !== 'true') return;
    this.timer = setInterval(() => {
      this.tick();
    }, 5000);
    this.timer.unref();
    this.tick();
  }

  private tick(): void {
    void this.reconcile().catch(() => {
      this.logger.error({ event: 'PORTFOLIO_TURN_GROUPING_FAILED' });
    });
  }

  /** Post-commit webhook wake-up. The durable sweep still recovers lost events. */
  requestReconcile(delayMs = PORTFOLIO_TURN_GROUP_POLICY.quietMs): void {
    if (
      this.shuttingDown ||
      this.config.get<string>('QUEUE_WORKERS_ENABLED') !== 'true'
    )
      return;
    const due = Date.now() + Math.max(0, delayMs);
    if (this.wakeTimer && this.wakeAt <= due) return;
    if (this.wakeTimer) clearTimeout(this.wakeTimer);
    this.wakeAt = due;
    this.wakeTimer = setTimeout(
      () => {
        this.wakeTimer = undefined;
        if (this.running) this.wakePending = true;
        else this.tick();
      },
      Math.max(0, due - Date.now()),
    );
    this.wakeTimer.unref();
  }

  onApplicationShutdown(): void {
    this.shuttingDown = true;
    if (this.timer) clearInterval(this.timer);
    if (this.wakeTimer) clearTimeout(this.wakeTimer);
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
          const staged = await withTenantTransaction(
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
          if (staged.status === 'WAIT')
            this.requestReconcile(
              Math.max(1, staged.readyAt.getTime() - Date.now()),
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
      if (this.wakePending) {
        this.wakePending = false;
        this.requestReconcile(0);
      }
    }
  }
}
