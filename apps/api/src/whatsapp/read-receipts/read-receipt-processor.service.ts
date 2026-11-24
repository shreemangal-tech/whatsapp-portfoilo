import { Inject, Injectable } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';

import { DatabaseService } from '../../database/database.service.js';
import { CredentialCipher } from '../credentials/credential-cipher.js';
import {
  MESSAGING_PROVIDER,
  type MessagingProvider,
} from '../provider/messaging-provider.js';
import type { ReadReceiptJobData } from './read-receipt-queue.js';
import {
  humanControlState,
  permitsAutomatedOperation,
} from '../../portfolio/channel/human-control-policy.js';

@Injectable()
export class ReadReceiptProcessor {
  constructor(
    private readonly database: DatabaseService,
    private readonly cipher: CredentialCipher,
    @Inject(MESSAGING_PROVIDER) private readonly provider: MessagingProvider,
  ) {}

  async process(data: ReadReceiptJobData): Promise<void> {
    const connection = await this.database.client.whatsAppConnection.findFirst({
      where: {
        clinicId: data.clinicId,
        connectionStatus: { not: 'DISABLED' },
        id: data.whatsappConnectionId,
      },
    });
    if (connection === null) {
      throw new UnrecoverableError('WHATSAPP_CONNECTION_UNAVAILABLE');
    }
    let accessToken: string;
    try {
      accessToken = this.cipher.decrypt(
        connection.accessTokenCiphertext,
        connection.tokenKeyVersion,
      );
    } catch {
      throw new UnrecoverableError('PROVIDER_CREDENTIAL_UNAVAILABLE');
    }
    // Queued read indicators are best-effort, not a delivery obligation.
    // Check the exact persisted inbound and channel immediately before the
    // external call. Preserve clinic-only legacy behavior. Once a provider
    // call starts, a later owner takeover cannot retract it.
    const inbound = await this.database.client.message.findFirst({
      where: {
        clinicId: data.clinicId,
        providerMessageId: data.providerMessageId,
        direction: 'INBOUND',
        conversation: { whatsappPhoneNumberId: connection.phoneNumberId },
      },
      select: {
        conversation: {
          select: {
            mode: true,
            handoffRequestedAt: true,
            takenOverAt: true,
            patient: { select: { deletedAt: true } },
            clinic: {
              select: {
                portfolioActivatedAt: true,
                businessWorkspace: true,
                deletedAt: true,
              },
            },
          },
        },
      },
    });
    if (
      !inbound ||
      inbound.conversation.patient.deletedAt ||
      inbound.conversation.clinic.deletedAt
    )
      return;
    const conversation = inbound.conversation;
    if (
      (conversation.clinic.businessWorkspace ||
        conversation.clinic.portfolioActivatedAt) &&
      !permitsAutomatedOperation(
        humanControlState(conversation),
        'READ_RECEIPT',
        false,
      )
    )
      return;
    await this.provider.markRead({
      connection: { accessToken, phoneNumberId: connection.phoneNumberId },
      providerMessageId: data.providerMessageId,
    });
  }
}
