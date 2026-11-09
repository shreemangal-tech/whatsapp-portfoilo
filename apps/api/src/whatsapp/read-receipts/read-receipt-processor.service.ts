import { Inject, Injectable } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';

import { DatabaseService } from '../../database/database.service.js';
import { CredentialCipher } from '../credentials/credential-cipher.js';
import {
  MESSAGING_PROVIDER,
  type MessagingProvider,
} from '../provider/messaging-provider.js';
import type { ReadReceiptJobData } from './read-receipt-queue.js';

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
    await this.provider.markRead({
      connection: { accessToken, phoneNumberId: connection.phoneNumberId },
      providerMessageId: data.providerMessageId,
    });
  }
}
