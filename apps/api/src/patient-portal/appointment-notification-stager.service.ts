import { Injectable } from '@nestjs/common';

import type { Prisma } from '@clinic/database';

import { CredentialCipher } from '../whatsapp/credentials/credential-cipher.js';
import { PortalGrantService } from './portal-grant.service.js';

export type NotificationActor =
  { actorType: 'SYSTEM' } | { actorType: 'USER'; actorUserId: string };

@Injectable()
export class AppointmentNotificationStager {
  constructor(
    private readonly grants: PortalGrantService,
    private readonly cipher: CredentialCipher,
  ) {}

  async stageInTransaction(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    appointmentId: string,
    actor: NotificationActor,
    options: { deferRotation?: boolean } = {},
  ): Promise<string> {
    await transaction.$queryRaw`
      SELECT "id" FROM "appointments"
      WHERE "clinic_id" = ${clinicId}::uuid AND "id" = ${appointmentId}::uuid
      FOR UPDATE
    `;
    const latest = await transaction.appointmentNotification.findFirst({
      orderBy: [{ generation: 'desc' }],
      select: { generation: true },
      where: {
        appointmentId,
        clinicId,
        purpose: 'APPOINTMENT_CONFIRMATION',
      },
    });
    const issued = await this.grants.issueInTransaction(
      transaction,
      clinicId,
      appointmentId,
      actor,
      undefined,
      options.deferRotation === true ? 'PENDING' : 'ACTIVE',
    );
    const encrypted = this.cipher.encrypt(issued.portalToken);
    if (options.deferRotation === true) {
      await transaction.appointmentNotification.updateMany({
        data: { lastError: 'APPOINTMENT_LINK_SUPERSEDED', status: 'FAILED' },
        where: {
          appointmentId,
          clinicId,
          messageId: null,
          status: { in: ['PENDING', 'FAILED'] },
        },
      });
    }
    const notification = await transaction.appointmentNotification.create({
      data: {
        appointmentId,
        clinicId,
        grantId: issued.grantId,
        replacedGrantId: issued.previousGrantId,
        generation: (latest?.generation ?? 0) + 1,
        portalTokenCiphertext: encrypted.ciphertext,
        portalTokenKeyVersion: encrypted.keyVersion,
        purpose: 'APPOINTMENT_CONFIRMATION',
      },
    });
    return notification.id;
  }
}
