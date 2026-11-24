import type { Prisma } from '@clinic/database';
import type { ProviderEvent } from '../provider/messaging-provider.js';

/** Provider IDs remain authoritative even if a contact's current number changed. */
export async function findOutboundReceiptMessage(
  database: Pick<Prisma.TransactionClient, 'message'>,
  clinicId: string,
  event: Extract<ProviderEvent, { type: 'MESSAGE_STATUS' }>,
) {
  const known = await database.message.findFirst({
    where: {
      clinicId,
      direction: 'OUTBOUND',
      providerMessageId: event.providerMessageId,
      conversation: { whatsappPhoneNumberId: event.phoneNumberId },
    },
  });
  if (known !== null || event.clientCorrelationId === undefined) return known;
  // An opaque callback ID is only a fallback for an unbound message in the
  // same tenant, sending channel and recipient. Never replace an existing ID.
  return database.message.findFirst({
    where: {
      clinicId,
      id: event.clientCorrelationId,
      direction: 'OUTBOUND',
      providerMessageId: null,
      conversation: {
        whatsappPhoneNumberId: event.phoneNumberId,
        patient: { whatsappE164: event.recipientE164 },
      },
    },
  });
}
