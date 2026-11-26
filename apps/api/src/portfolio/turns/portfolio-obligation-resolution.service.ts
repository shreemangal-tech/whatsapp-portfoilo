import { completeResolvedTurns } from './turn-delivery-reconciliation.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { resolveResponseObligationSchema } from '@clinic/contracts';
import { AuditService } from '../../audit/audit.service.js';
import { currentRequestId } from '../../common/request-context.js';
import { DatabaseService } from '../../database/database.service.js';
import { withTenantTransaction } from '../../database/tenant-transaction-context.js';
import type { ClinicContext } from '../../tenancy/clinic-context.types.js';

@Injectable()
export class PortfolioObligationResolutionService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async resolve(
    access: ClinicContext,
    actorUserId: string,
    conversationId: string,
    obligationId: string,
    raw: unknown,
  ) {
    if (access.role !== 'OWNER' || access.readOnlySupport)
      throw new ForbiddenException('Owner access required.');
    const parsed = resolveResponseObligationSchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException(
        'Choose a delivered reply and confirm that it answers this request.',
      );
    const clinicId = access.clinicId;
    return withTenantTransaction(this.database.client, clinicId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
      const lane = await tx.conversation.findFirst({
        where: {
          id: conversationId,
          clinicId,
          patient: { deletedAt: null },
          clinic: {
            status: 'ACTIVE',
            deletedAt: null,
            portfolioActivatedAt: { not: null },
          },
        },
        select: { patientId: true },
      });
      if (!lane) throw new NotFoundException('Conversation not found.');
      await tx.$queryRaw`SELECT id FROM patients WHERE clinic_id = ${clinicId}::uuid AND id = ${lane.patientId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM conversations WHERE clinic_id = ${clinicId}::uuid AND id = ${conversationId}::uuid FOR UPDATE`;
      const currentLane = await tx.conversation.findFirst({
        where: {
          clinicId,
          id: conversationId,
          patientId: lane.patientId,
          patient: { deletedAt: null },
        },
        select: { id: true },
      });
      if (!currentLane) throw new NotFoundException('Conversation not found.');
      const member = await tx.clinicUser.findFirst({
        where: {
          clinicId,
          userId: actorUserId,
          role: 'OWNER',
          status: 'ACTIVE',
          user: { status: 'ACTIVE' },
        },
        select: { id: true },
      });
      if (!member) throw new ForbiddenException('Owner access required.');
      await tx.$queryRaw`SELECT id FROM messages WHERE clinic_id = ${clinicId}::uuid AND conversation_id = ${conversationId}::uuid AND id = ${parsed.data.messageId}::uuid FOR SHARE`;
      await tx.$queryRaw`SELECT id FROM response_obligations WHERE clinic_id = ${clinicId}::uuid AND conversation_id = ${conversationId}::uuid AND id = ${obligationId}::uuid FOR UPDATE`;
      const obligation = await tx.responseObligation.findFirst({
        where: {
          id: obligationId,
          clinicId,
          conversationId,
          contactId: lane.patientId,
        },
        include: {
          envelopes: { select: { envelope: { select: { turnId: true } } } },
          sourceInput: { select: { message: { select: { createdAt: true } } } },
        },
      });
      if (!obligation) throw new NotFoundException('Request not found.');
      if (obligation.state === 'RESOLVED')
        return { id: obligationId, state: 'RESOLVED' as const };
      if (obligation.state === 'SUPERSEDED')
        throw new ConflictException('This request has been replaced.');
      const evidence = await tx.message.findFirst({
        where: {
          id: parsed.data.messageId,
          clinicId,
          conversationId,
          direction: 'OUTBOUND',
          senderType: 'USER',
          sentByUserId: actorUserId,
          status: { in: ['DELIVERED', 'READ'] },
          createdAt: { gte: obligation.sourceInput.message.createdAt },
        },
        select: { id: true, providerMessageId: true },
      });
      if (!evidence)
        throw new ConflictException(
          'Choose your delivered reply from this conversation after the request.',
        );
      await tx.responseObligation.update({
        where: { id: obligationId },
        data: {
          state: 'RESOLVED',
          resolutionEvidence: {
            kind: 'OWNER_CONFIRMED_DELIVERED_REPLY',
            actorUserId,
            messageId: evidence.id,
            providerMessageId: evidence.providerMessageId,
          },
        },
      });
      await completeResolvedTurns(
        tx,
        clinicId,
        conversationId,
        [
          obligation.sourceTurnId,
          ...obligation.envelopes.map((link) => link.envelope.turnId),
        ],
        'OWNER_CONFIRMED_DELIVERED_REPLY',
      );
      await this.audit.record(tx, {
        clinicId,
        actorUserId,
        action: 'PORTFOLIO_REQUEST_RESOLVED',
        entityType: 'ResponseObligation',
        entityId: obligationId,
        requestId: currentRequestId(),
        before: { state: obligation.state },
        after: { state: 'RESOLVED', messageId: evidence.id },
      });
      return { id: obligationId, state: 'RESOLVED' as const };
    });
  }
}
