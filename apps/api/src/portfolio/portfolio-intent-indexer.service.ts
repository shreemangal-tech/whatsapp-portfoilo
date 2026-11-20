import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';

import { DatabaseService } from '../database/database.service.js';
import { compilePublishedIntentBatch } from './portfolio-intent-catalog.js';

const scanIntervalMs = 20_000;
const leaseMs = 90_000;

/** Bounded retry delay: a busy or unavailable AI provider never blocks Save. */
export function nextIntentRetryDelayMs(attempts: number): number {
  return Math.min(
    30 * 60_000,
    30_000 * 2 ** Math.min(6, Math.max(0, attempts - 1)),
  );
}

@Injectable()
export class PortfolioIntentIndexerService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(PortfolioIntentIndexerService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly database: DatabaseService) {}

  onApplicationBootstrap(): void {
    if (process.env.QUEUE_WORKERS_ENABLED !== 'true') return;
    this.timer = setInterval(
      () => void this.reconcile(),
      scanIntervalMs,
    ).unref();
    void this.reconcile();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async reconcile(now = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const leaseBefore = new Date(now.getTime() - leaseMs);
      const jobs = await this.database.client.portfolioAssistant.findMany({
        where: {
          aiEnabled: true,
          intentIndexRequestedAt: { not: null },
          intentIndexNextAttemptAt: { lte: now },
          OR: [
            { intentIndexClaimedAt: null },
            { intentIndexClaimedAt: { lt: leaseBefore } },
          ],
        },
        select: { clinicId: true },
        orderBy: [{ intentIndexNextAttemptAt: 'asc' }, { clinicId: 'asc' }],
        take: 8,
      });
      for (const { clinicId } of jobs)
        await this.process(clinicId, now, leaseBefore);
    } catch (error) {
      this.logger.warn({
        event: 'INTENT_INDEX_SCAN_FAILED',
        kind: error instanceof Error ? error.name : 'unknown',
      });
    } finally {
      this.running = false;
    }
  }

  private async process(
    clinicId: string,
    now: Date,
    leaseBefore: Date,
  ): Promise<void> {
    const [claimed] = await this.database.client.$queryRaw<
      { claimedAt: Date; attempts: number }[]
    >`
      UPDATE portfolio_assistants SET
        intent_index_claimed_at = ${now},
        intent_index_attempts = intent_index_attempts + 1
      WHERE clinic_id = ${clinicId}::uuid
        AND ai_enabled = true
        AND intent_index_requested_at IS NOT NULL
        AND intent_index_next_attempt_at <= ${now}
        AND (intent_index_claimed_at IS NULL
          OR intent_index_claimed_at < ${leaseBefore})
      RETURNING intent_index_claimed_at AS "claimedAt",
                intent_index_attempts AS "attempts"
    `;
    if (!claimed) return;
    try {
      const outcome = await compilePublishedIntentBatch(
        this.database.client,
        clinicId,
        claimed.claimedAt,
      );
      if (outcome === 'DONE') {
        await this.database.client.$executeRaw`
          UPDATE portfolio_assistants SET
            intent_index_requested_at = NULL,
            intent_index_claimed_at = NULL,
            intent_index_next_attempt_at = NULL,
            intent_index_attempts = 0,
            intent_index_last_error = NULL,
            intent_index_work_json = '{}'::jsonb
          WHERE clinic_id = ${clinicId}::uuid
            AND intent_index_claimed_at = ${claimed.claimedAt}
        `;
      } else if (outcome === 'RETRY') {
        await this.release(
          clinicId,
          claimed.claimedAt,
          claimed.attempts,
          'MODEL_OR_BUDGET_UNAVAILABLE',
        );
      }
    } catch (error) {
      await this.release(
        clinicId,
        claimed.claimedAt,
        claimed.attempts,
        error instanceof Error ? error.name.slice(0, 100) : 'INDEX_FAILED',
      );
    }
  }

  private async release(
    clinicId: string,
    claimedAt: Date,
    attempts: number,
    reason: string,
  ): Promise<void> {
    const next = new Date(Date.now() + nextIntentRetryDelayMs(attempts));
    await this.database.client.$executeRaw`
      UPDATE portfolio_assistants SET
        intent_index_claimed_at = NULL,
        intent_index_next_attempt_at = ${next},
        intent_index_last_error = ${reason}
      WHERE clinic_id = ${clinicId}::uuid
        AND intent_index_claimed_at = ${claimedAt}
    `;
    this.logger.warn({ event: 'INTENT_INDEX_RETRY', kind: reason });
  }
}
