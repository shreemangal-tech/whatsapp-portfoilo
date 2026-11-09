import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import type { ProviderEvent } from '@clinic/whatsapp';
import { z } from 'zod';
import type { FirebaseWhatsAppConnectionService } from './connection.service.js';
import {
  connectionError,
  connectionInconsistent,
  whatsAppClaimSchema,
  whatsAppLookupKey,
  type NativeWhatsAppConnection,
} from './connection-records.js';
import { outboundJobSchema, outboundSender } from './outbound-records.js';
import { nativeMessageSchema } from './message-records.js';
import {
  deliveryRouteKey,
  deliveryRouteSchema,
  deliveryIdentityFromJob,
  sameDeliveryIdentity,
  type DeliveryIdentity,
} from './delivery-identity.js';

export interface WebhookDestination {
  clinicId: string;
  connectionId: string;
  connectionRevision: string;
  active: boolean;
  disabled: boolean;
  current: NativeWhatsAppConnection | null;
  verified: boolean;
}
const invalid = () =>
  connectionError(
    400,
    'INVALID_WEBHOOK_PAYLOAD',
    'The webhook message identity is invalid.',
  );
const clinicSchema = z.object({
  status: z.string(),
  deletedAt: z.iso.datetime().nullable(),
});

/** Signed delivery is routed by immutable message ownership before active phone ownership. */
export class FirebaseWebhookDestinationResolver {
  constructor(
    private readonly db: Firestore,
    private readonly connections: FirebaseWhatsAppConnectionService,
  ) {}

  async resolve(
    tx: ConditionalTransaction,
    event: ProviderEvent,
    appId: string,
  ): Promise<WebhookDestination> {
    if (event.type === 'MESSAGE_STATUS') {
      const routeDoc = await tx.get(
        this.db.doc(
          'whatsappDeliveryRoutes/' +
            deliveryRouteKey(
              appId,
              event.phoneNumberId,
              event.providerMessageId,
            ),
        ),
      );
      let identity: DeliveryIdentity | null = null;
      let expectedSender: ReturnType<typeof outboundSender> | null = null;
      if (routeDoc.exists) {
        const route = deliveryRouteSchema.parse(routeDoc.data());
        if (
          route.conflicted ||
          route.providerMessageId !== event.providerMessageId
        )
          throw invalid();
        identity = route;
      }
      if (
        event.clientCorrelationId &&
        z.uuid().safeParse(event.clientCorrelationId).success
      ) {
        const jobDoc = await tx.get(
          this.db.doc('whatsappOutboundJobs/' + event.clientCorrelationId),
        );
        if (jobDoc.exists) {
          const job = outboundJobSchema.parse(jobDoc.data());
          const owned = deliveryIdentityFromJob(job);
          if (
            job.id !== event.clientCorrelationId ||
            (job.providerMessageId !== null &&
              job.providerMessageId !== event.providerMessageId) ||
            (identity && !sameDeliveryIdentity(identity, owned))
          )
            throw invalid();
          identity = owned;
          expectedSender = outboundSender(job);
        }
      }
      if (identity) {
        if (
          identity.providerAppId !== appId ||
          identity.phoneNumberId !== event.phoneNumberId ||
          identity.peerE164 !== event.recipientE164 ||
          (event.clientCorrelationId !== undefined &&
            event.clientCorrelationId !== identity.messageId)
        )
          throw invalid();
        const message = nativeMessageSchema.parse(
          (
            await tx.get(
              this.db.doc(
                `clinics/${identity.clinicId}/messages/${identity.messageId}`,
              ),
            )
          ).data(),
        );
        if (
          message.id !== identity.messageId ||
          message.clinicId !== identity.clinicId ||
          message.conversationId !== identity.conversationId ||
          message.connectionId !== identity.connectionId ||
          message.providerAppId !== identity.providerAppId ||
          message.phoneNumberId !== identity.phoneNumberId ||
          message.peerE164 !== identity.peerE164 ||
          message.direction !== 'OUTBOUND' ||
          (expectedSender !== null &&
            (message.outboundJobId !== identity.messageId ||
              message.senderType !== expectedSender.senderType ||
              message.sentByUserId !== expectedSender.sentByUserId)) ||
          ['NOT_STARTED', 'REJECTED'].includes(message.outboundSendState) ||
          (message.providerMessageId !== null &&
            message.providerMessageId !== event.providerMessageId)
        )
          throw invalid();
        const clinic = clinicSchema.parse(
          (await tx.get(this.db.doc('clinics/' + identity.clinicId))).data(),
        );
        const row = await this.connections.load(tx, identity.clinicId);
        return {
          clinicId: identity.clinicId,
          connectionId: identity.connectionId,
          connectionRevision: identity.connectionRevision,
          verified: true,
          active: clinic.status === 'ACTIVE' && clinic.deletedAt === null,
          disabled: row?.connectionStatus === 'DISABLED',
          current:
            row?.id === identity.connectionId &&
            row.phoneNumberId === identity.phoneNumberId &&
            row.providerAppId === appId
              ? row
              : null,
        };
      }
    }
    const claim = whatsAppClaimSchema.safeParse(
      (
        await tx.get(
          this.db.doc(
            'whatsappPhoneClaims/' + whatsAppLookupKey(event.phoneNumberId),
          ),
        )
      ).data(),
    );
    if (
      !claim.success ||
      claim.data.kind !== 'phone' ||
      claim.data.digest !== whatsAppLookupKey(event.phoneNumberId)
    )
      throw connectionError(
        503,
        'WEBHOOK_CONNECTION_NOT_FOUND',
        'The webhook destination is unavailable.',
      );
    const row = await this.connections.load(tx, claim.data.clinicId);
    const clinic = clinicSchema.safeParse(
      (await tx.get(this.db.doc('clinics/' + claim.data.clinicId))).data(),
    );
    if (
      row?.id !== claim.data.connectionId ||
      row.phoneNumberId !== event.phoneNumberId ||
      !clinic.success
    )
      throw connectionInconsistent();
    if (row.providerAppId !== null && row.providerAppId !== appId)
      throw connectionError(
        503,
        'WEBHOOK_APP_MISMATCH',
        'The webhook destination requires app configuration review.',
      );
    return {
      clinicId: row.clinicId,
      connectionId: row.id,
      connectionRevision: row.revision,
      verified: event.type === 'INBOUND_MESSAGE',
      active: clinic.data.status === 'ACTIVE' && clinic.data.deletedAt === null,
      disabled: row.connectionStatus === 'DISABLED',
      current: row,
    };
  }
}
