import type { Prisma } from '@clinic/database';

export const memoryRedactedSource = '[memory-redacted source]';

export interface MessageChronology {
  id: string;
  createdAt: Date;
  providerMessageId: string | null;
  direction?: string;
}

/** First signed ingress receipt, not the provider's declared message time.
 * Call only for already scoped message rows. Missing external receipts do not
 * become fresh sources after erasure. Internal rows retain server-created time.
 */
export async function loadSourceArrivals(
  tx: Prisma.TransactionClient,
  clinicId: string,
  messages: readonly MessageChronology[],
): Promise<ReadonlyMap<string, Date>> {
  const external = messages.filter(
    (message) =>
      message.direction !== 'OUTBOUND' && message.providerMessageId !== null,
  );
  if (!external.length) return new Map();
  const receipts = await tx.webhookEvent.findMany({
    where: {
      clinicId,
      provider: 'META',
      eventKey: {
        in: [
          ...new Set(
            external.flatMap((message) =>
              message.providerMessageId ? [message.providerMessageId] : [],
            ),
          ),
        ],
      },
    },
    select: { eventKey: true, receivedAt: true },
  });
  const byProvider = new Map(
    receipts.map((receipt) => [receipt.eventKey, receipt.receivedAt]),
  );
  return new Map(
    external.flatMap((message) => {
      const arrival = message.providerMessageId
        ? byProvider.get(message.providerMessageId)
        : undefined;
      return arrival ? [[message.id, arrival] as const] : [];
    }),
  );
}

export function isSourceAfterErasure(
  message: MessageChronology,
  watermark: Date | null,
  arrivals: ReadonlyMap<string, Date>,
): boolean {
  if (!watermark) return true;
  if (message.createdAt <= watermark) return false;
  // Outbound and internal message timestamps are server-owned. External inbound
  // requires both original provider time and trusted arrival after the boundary.
  if (message.direction === 'OUTBOUND' || message.providerMessageId === null)
    return true;
  const receivedAt = arrivals.get(message.id);
  return receivedAt !== undefined && receivedAt > watermark;
}
