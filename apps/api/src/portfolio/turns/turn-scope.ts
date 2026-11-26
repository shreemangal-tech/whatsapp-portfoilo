import type { Prisma } from '@clinic/database';
import { z } from 'zod';

export const turnScopeSchema = z.strictObject({
  clinicId: z.uuid(),
  conversationId: z.uuid(),
  contactId: z.uuid(),
});
export type TurnScope = z.infer<typeof turnScopeSchema>;

/** Trusted internal callers only; never take tenant scope from a model. */
export async function lockTurnLane(
  tx: Prisma.TransactionClient,
  raw: TurnScope,
) {
  const scope = turnScopeSchema.parse(raw);
  await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${scope.clinicId}::uuid FOR UPDATE`;
  await tx.$queryRaw`
    SELECT id FROM patients WHERE clinic_id = ${scope.clinicId}::uuid
      AND id = ${scope.contactId}::uuid FOR UPDATE
  `;
  await tx.$queryRaw`
    SELECT id FROM conversations WHERE clinic_id = ${scope.clinicId}::uuid
      AND id = ${scope.conversationId}::uuid AND patient_id = ${scope.contactId}::uuid FOR UPDATE
  `;
  const lane = await tx.conversation.findFirst({
    where: {
      clinicId: scope.clinicId,
      id: scope.conversationId,
      patientId: scope.contactId,
      mode: 'BOT',
      patient: { deletedAt: null },
      clinic: {
        status: 'ACTIVE',
        deletedAt: null,
        portfolioActivatedAt: { not: null },
      },
    },
    select: {
      automationRevision: true,
      patient: {
        select: {
          memoryEpoch: true,
          memoryRevision: true,
          name: true,
          whatsappE164: true,
        },
      },
    },
  });
  if (!lane) throw new Error('TURN_LANE_NOT_AVAILABLE');
  return { scope, lane };
}
