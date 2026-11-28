import type { Prisma } from '@clinic/database';

/** Meta timestamps can tie; signed webhook arrival order resolves those ties. */
export async function latestPortfolioInbound(
  client: Pick<Prisma.TransactionClient, '$queryRaw'>,
  clinicId: string,
  conversationId: string,
) {
  const [latest] = await client.$queryRaw<
    {
      providerMessageId: string | null;
      verified: boolean;
      createdAt: Date;
    }[]
  >`
    SELECT m.provider_message_id AS "providerMessageId", w.id IS NOT NULL AS verified,
      m.created_at AS "createdAt"
    FROM messages m
    LEFT JOIN webhook_events w
      ON w.clinic_id = m.clinic_id AND w.event_key = m.provider_message_id
    WHERE m.clinic_id = ${clinicId}::uuid
      AND m.conversation_id = ${conversationId}::uuid
      AND m.direction = 'INBOUND'
    ORDER BY m.created_at DESC, w.received_at DESC NULLS LAST,
      w.id DESC NULLS LAST, m.id DESC
    LIMIT 1
  `;
  return latest;
}
