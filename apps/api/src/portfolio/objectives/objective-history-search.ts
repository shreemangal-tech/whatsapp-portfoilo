import type { Prisma, PrismaClient } from '@clinic/database';
import { z } from 'zod';

import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import { redactConversationContacts } from '../portfolio-context-privacy.js';
import {
  assertCurrentLease,
  type TurnLease,
} from '../turns/durable-turn-store.js';
import {
  lockTurnLane,
  type TurnLaneOptions,
  type TurnScope,
} from '../turns/turn-scope.js';
import { boundedHistoryTerms } from './history-terms.js';

interface HistoryRow {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  senderType: string;
  status: string;
  text: string;
  createdAt: Date;
  matchedTerms: number;
  fullTextRank: number;
}

/**
 * Scoped SQL lexical pilot. No external model, mutation, embeddings or
 * full-tenant search. The caller must trigger retrieval based on unresolved
 * references, not business keywords. Do not expose raw results in prompts.
 */
export class ObjectiveHistorySearch {
  constructor(private readonly db: PrismaClient) {}

  async search(raw: TurnScope, lease: TurnLease, query: string, limit = 10) {
    return withTenantTransaction(this.db, raw.clinicId, async (tx) => {
      await lockTurnLane(tx, raw);
      await assertCurrentLease(tx, raw, lease);
      const result = await this.searchInTransaction(
        tx,
        raw,
        lease.turnId,
        query,
        limit,
      );
      await assertCurrentLease(tx, raw, lease);
      return result;
    });
  }

  /** Internal snapshot read; caller validates the turn lease or committed state. */
  async searchInTransaction(
    tx: Prisma.TransactionClient,
    raw: TurnScope,
    turnId: string,
    query: string,
    limit = 10,
    options?: TurnLaneOptions,
  ) {
    const size = z.number().int().min(1).max(50).parse(limit);
    const terms = boundedHistoryTerms(query);
    const { scope, lane } = await lockTurnLane(tx, raw, options);
    const tombstones = await tx.customerMemoryTombstone.findMany({
      where: { clinicId: scope.clinicId, contactId: scope.contactId },
      select: { field: true, sourceWatermark: true },
    });
    if (tombstones.some((row) => row.field === null)) {
      return {
        status: 'BLOCKED' as const,
        reason: 'MEMORY_REDACTION_REQUIRED',
      };
    }
    const maxWatermark =
      tombstones.reduce<Date | null>(
        (latest, row) =>
          !latest || row.sourceWatermark > latest
            ? row.sourceWatermark
            : latest,
        null,
      ) ?? null;
    if (!terms.length)
      return {
        status: 'READY' as const,
        matches: [],
        memoryEpoch: lane.patient.memoryEpoch,
      };
    const current = await tx.conversationTurnInput.findMany({
      where: {
        clinicId: scope.clinicId,
        conversationId: scope.conversationId,
        turnId: turnId,
      },
      select: { message: { select: { createdAt: true } } },
      orderBy: { position: 'asc' },
    });
    if (!current.length) throw new Error('HISTORY_CURRENT_INPUT_MISSING');
    const cutoff = new Date(
      Math.min(...current.map(({ message }) => message.createdAt.getTime())),
    );
    // Bound outputs, not the history window. Keep source ID, role and time.
    // Use plain-text tsquery (no model-provided SQL syntax), plus normalized
    // exact substring matches for scripts not well handled by FTS.
    const rows = await tx.$queryRaw<HistoryRow[]>`
      WITH terms AS (
        SELECT jsonb_array_elements_text(${JSON.stringify(terms)}::jsonb) AS term
      ), visible AS (
        SELECT m.id, m.direction, m.sender_type, m.status, m.text_body, m.created_at,
          lower(normalize(m.text_body, NFKC)) AS normalized
        FROM messages m
        JOIN conversations c ON c.clinic_id = m.clinic_id AND c.id = m.conversation_id
        WHERE m.clinic_id = ${scope.clinicId}::uuid
          AND m.conversation_id = ${scope.conversationId}::uuid
          AND c.patient_id = ${scope.contactId}::uuid
          AND m.created_at < ${cutoff}
          AND (${maxWatermark}::timestamptz IS NULL OR m.created_at > ${maxWatermark}::timestamptz)
          AND (${maxWatermark}::timestamptz IS NULL OR m.direction = 'OUTBOUND'
            OR m.provider_message_id IS NULL OR EXISTS (
              SELECT 1 FROM webhook_events receipt
              WHERE receipt.clinic_id = m.clinic_id AND receipt.provider = 'META'
                AND receipt.event_key = m.provider_message_id
                AND receipt.received_at > ${maxWatermark}::timestamptz
            ))
          AND m.message_type = 'TEXT' AND m.text_body IS NOT NULL
          AND (
            (m.direction = 'INBOUND' AND m.status = 'RECEIVED')
            OR (m.direction = 'OUTBOUND' AND m.status IN ('DELIVERED', 'READ'))
          )
      ), ranked AS (
        SELECT v.*,
          (SELECT count(*)::int FROM terms WHERE strpos(v.normalized, term) > 0) AS matched_terms,
          ts_rank(to_tsvector('simple', v.normalized),
            plainto_tsquery('simple', ${terms.join(' ')})) AS full_text_rank
        FROM visible v
      )
      SELECT id, direction::text, sender_type::text AS "senderType", status::text,
        text_body AS text, created_at AS "createdAt",
        matched_terms AS "matchedTerms", full_text_rank AS "fullTextRank"
      FROM ranked
      WHERE matched_terms > 0 OR full_text_rank > 0
      ORDER BY matched_terms DESC, full_text_rank DESC, created_at DESC, id DESC
      LIMIT ${size}::int
    `;
    return {
      status: 'READY' as const,
      memoryEpoch: lane.patient.memoryEpoch,
      matches: rows.map(({ text, ...row }) => ({
        ...row,
        text: redactConversationContacts(text),
      })),
    };
  }
}
