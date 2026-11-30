import type { Prisma } from '@clinic/database';
import type { TurnScope } from './turn-scope.js';

/** Caller holds the tenant conversation lane lock. Use the same persisted
 * receipt order as grouping. Provider timestamps have only second precision;
 * ordering their ties by random message UUIDs can suppress a current reply. */
export async function hasNewerCommittedReply(
  tx: Prisma.TransactionClient,
  scope: TurnScope,
  turnId: string,
): Promise<boolean> {
  const [result] = await tx.$queryRaw<{ stale: boolean }[]>`
    WITH latest AS (
      SELECT COALESCE(receipt.received_at, m.created_at) AS received_at, m.id
      FROM conversation_turn_inputs i
      JOIN messages m ON m.clinic_id = i.clinic_id
        AND m.conversation_id = i.conversation_id AND m.id = i.message_id
      LEFT JOIN webhook_events receipt ON receipt.clinic_id = m.clinic_id
        AND receipt.provider = 'META' AND receipt.event_key = m.provider_message_id
      WHERE i.clinic_id = ${scope.clinicId}::uuid
        AND i.conversation_id = ${scope.conversationId}::uuid
        AND i.turn_id = ${turnId}::uuid
      ORDER BY received_at DESC, m.id DESC LIMIT 1
    )
    SELECT EXISTS (
      SELECT 1 FROM conversation_turns t
      JOIN portfolio_turn_envelopes e ON e.clinic_id = t.clinic_id
        AND e.conversation_id = t.conversation_id AND e.turn_id = t.id
      JOIN messages o ON o.clinic_id = e.clinic_id
        AND o.conversation_id = e.conversation_id AND o.id = e.message_id
      JOIN conversation_turn_inputs i ON i.clinic_id = t.clinic_id
        AND i.conversation_id = t.conversation_id AND i.turn_id = t.id
      JOIN messages m ON m.clinic_id = i.clinic_id
        AND m.conversation_id = i.conversation_id AND m.id = i.message_id
      LEFT JOIN webhook_events receipt ON receipt.clinic_id = m.clinic_id
        AND receipt.provider = 'META' AND receipt.event_key = m.provider_message_id
      CROSS JOIN latest l
      WHERE t.clinic_id = ${scope.clinicId}::uuid
        AND t.conversation_id = ${scope.conversationId}::uuid
        AND t.contact_id = ${scope.contactId}::uuid
        AND t.id <> ${turnId}::uuid
        AND t.status IN ('COMMITTED', 'COMPLETED')
        AND o.direction = 'OUTBOUND' AND o.status <> 'FAILED'
        AND o.created_at >= l.received_at
        AND (COALESCE(receipt.received_at, m.created_at), m.id) > (l.received_at, l.id)
    ) AS stale
  `;
  return result?.stale === true;
}
