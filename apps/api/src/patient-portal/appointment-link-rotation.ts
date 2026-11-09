import type { Prisma } from '@clinic/database';

export async function activateReplacementGrantForMessage(
  transaction: Prisma.TransactionClient,
  messageId: string,
): Promise<void> {
  const notification = await transaction.appointmentNotification.findUnique({
    select: { appointmentId: true, clinicId: true, grantId: true },
    where: { messageId },
  });
  if (notification?.grantId == null) return;

  await transaction.$queryRaw`
    SELECT "id" FROM "appointment_portal_grants"
    WHERE "clinic_id" = ${notification.clinicId}::uuid
      AND "appointment_id" = ${notification.appointmentId}::uuid
    FOR UPDATE
  `;
  const replacement = await transaction.appointmentPortalGrant.findFirst({
    select: { id: true, status: true },
    where: {
      appointmentId: notification.appointmentId,
      clinicId: notification.clinicId,
      id: notification.grantId,
    },
  });
  if (replacement?.status !== 'PENDING') return;

  const revokedAt = new Date();
  const active = await transaction.appointmentPortalGrant.findMany({
    select: { id: true },
    where: {
      appointmentId: notification.appointmentId,
      clinicId: notification.clinicId,
      status: 'ACTIVE',
    },
  });
  const activeIds = active.map(({ id }) => id);
  if (activeIds.length > 0) {
    await transaction.appointmentPortalSession.updateMany({
      data: { revokedAt },
      where: {
        clinicId: notification.clinicId,
        grantId: { in: activeIds },
        revokedAt: null,
      },
    });
    await transaction.appointmentPortalGrant.updateMany({
      data: { revokedAt, status: 'REVOKED' },
      where: { id: { in: activeIds }, status: 'ACTIVE' },
    });
  }
  await transaction.appointmentPortalGrant.update({
    data: { revokedAt: null, status: 'ACTIVE' },
    where: { id: replacement.id },
  });
}

export async function restorePriorGrantForFailedMessage(
  transaction: Prisma.TransactionClient,
  messageId: string,
): Promise<void> {
  const notification = await transaction.appointmentNotification.findUnique({
    select: {
      appointmentId: true,
      clinicId: true,
      grantId: true,
      replacedGrantId: true,
    },
    where: { messageId },
  });
  if (!notification) return;
  if (!notification.grantId || !notification.replacedGrantId) return;

  await transaction.$queryRaw`
    SELECT "id" FROM "appointment_portal_grants"
    WHERE "clinic_id" = ${notification.clinicId}::uuid
      AND "appointment_id" = ${notification.appointmentId}::uuid
    FOR UPDATE
  `;
  const prior = await transaction.appointmentPortalGrant.findFirst({
    select: { expiresAt: true, id: true, status: true },
    where: {
      appointmentId: notification.appointmentId,
      clinicId: notification.clinicId,
      id: notification.replacedGrantId,
    },
  });
  if (prior?.status !== 'REVOKED' || prior.expiresAt <= new Date()) return;

  const revokedAt = new Date();
  await transaction.appointmentPortalSession.updateMany({
    data: { revokedAt },
    where: {
      clinicId: notification.clinicId,
      grantId: notification.grantId,
      revokedAt: null,
    },
  });
  await transaction.appointmentPortalGrant.updateMany({
    data: { revokedAt, status: 'REVOKED' },
    where: { id: notification.grantId, status: 'ACTIVE' },
  });
  await transaction.appointmentPortalGrant.update({
    data: { revokedAt: null, status: 'ACTIVE' },
    where: { id: prior.id },
  });
}
