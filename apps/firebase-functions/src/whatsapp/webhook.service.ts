import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { purgeJobSchema } from '../record-deletion/purge-records.js';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import {
  parseMetaWebhook,
  parseStoredProviderEvent,
  serializeProviderEvent,
  verifyMetaWebhookSignature,
} from '@clinic/whatsapp';
import { z } from 'zod';
import type { FirebaseWhatsAppConnectionService } from './connection.service.js';
import type { WhatsAppCredentialVault } from './credential-vault.js';
import {
  connectionError,
  connectionInconsistent,
  nativeWhatsAppConnectionSchema,
  whatsAppClaimSchema,
  whatsAppLookupKey,
} from './connection-records.js';
import { WhatsAppAccountGate } from './account-gate.js';
import { scopedMessageKey } from './message-records.js';
import { FirebaseWebhookDestinationResolver } from './webhook-destination.js';
import { deliveryRouteKey } from './delivery-identity.js';
import {
  purgedTransportKey,
  purgedTransportSchema,
  purgingContactKey,
  purgingContactSchema,
  preparePurgedTransport,
} from './purged-messages.js';
import {
  callbackJobSchema,
  callbackStateSchema,
  webhookRecordSchema,
  type NativeWebhookConfig,
} from './webhook-records.js';

const invalidSubscription = () =>
  connectionError(
    403,
    'INVALID_WEBHOOK_SUBSCRIPTION',
    'The webhook verification request is invalid.',
  );
const invalidPayload = () =>
  connectionError(
    400,
    'INVALID_WEBHOOK_PAYLOAD',
    'The webhook payload is invalid.',
  );
const digest = (value: string | Buffer) =>
  createHash('sha256').update(value).digest('hex');
export const nativeWebhookKey = (eventKey: string) =>
  digest(JSON.stringify(['META', eventKey]));
const matches = (left: string, right: string) =>
  timingSafeEqual(Buffer.from(digest(left)), Buffer.from(digest(right)));
const clinicSchema = z.object({
  status: z.string(),
  deletedAt: z.iso.datetime().nullable(),
});

export class FirebaseWhatsAppWebhookService {
  private readonly accounts: WhatsAppAccountGate;
  constructor(
    private readonly db: Firestore,
    private readonly connections: FirebaseWhatsAppConnectionService,
    private readonly vault: WhatsAppCredentialVault | null,
    private readonly config: NativeWebhookConfig | null,
    private readonly now = () => new Date(),
  ) {
    this.accounts = new WhatsAppAccountGate(db);
  }

  async verify(mode: unknown, token: unknown, challenge: unknown) {
    if (
      mode !== 'subscribe' ||
      typeof token !== 'string' ||
      token.length < 16 ||
      token.length > 512 ||
      typeof challenge !== 'string' ||
      challenge.length === 0 ||
      challenge.length > 2048
    )
      throw invalidSubscription();
    const config = this.configuration();
    if (config.verifyToken !== undefined) {
      if (!matches(token, config.verifyToken)) throw invalidSubscription();
      await conditionalTransaction(this.db, async (tx) => {
        const state = this.db.doc('whatsappPlatformState/META'),
          job = this.db.doc('whatsappCallbackJobs/META');
        await tx.getAll(state, job);
        const at = this.now().toISOString(),
          revision = randomUUID();
        tx.set(state, {
          appId: config.appId,
          callbackVerifiedAt: at,
          revision,
        });
        tx.set(
          job,
          callbackJobSchema.parse({
            appId: config.appId,
            callbackVerifiedAt: at,
            revision,
            cursor: null,
            workPending: true,
            updatedCount: 0,
            nextAttemptAt: at,
            updatedAt: at,
          }),
        );
        tx.create(this.db.doc('platformAuditLogs/' + randomUUID()), {
          action: 'WHATSAPP_PLATFORM_CALLBACK_VERIFIED',
          actorType: 'SYSTEM',
          actorUserId: null,
          entityType: 'WHATSAPP_PLATFORM_STATE',
          entityId: 'META',
          appId: config.appId,
          verificationRevision: revision,
          callbackVerifiedAt: at,
          createdAt: at,
        });
      });
      return challenge;
    }
    await conditionalTransaction(this.db, async (tx) => {
      const claim = whatsAppClaimSchema.safeParse(
        (
          await tx.get(
            this.db.doc('whatsappVerifyClaims/' + whatsAppLookupKey(token)),
          )
        ).data(),
      );
      if (
        !claim.success ||
        claim.data.kind !== 'verify' ||
        claim.data.digest !== whatsAppLookupKey(token)
      )
        throw invalidSubscription();
      const row = await this.connections.load(tx, claim.data.clinicId),
        clinic = clinicSchema.safeParse(
          (await tx.get(this.db.doc('clinics/' + claim.data.clinicId))).data(),
        );
      if (
        row?.id !== claim.data.connectionId ||
        row.verifyTokenHash !== claim.data.digest ||
        row.connectionStatus === 'DISABLED' ||
        !clinic.success ||
        clinic.data.status !== 'ACTIVE' ||
        clinic.data.deletedAt !== null
      )
        throw invalidSubscription();
      await this.connections.verifyClaims(tx, row.clinicId, row);
      let storedToken: string;
      try {
        if (!this.vault) throw invalidSubscription();
        storedToken = this.vault.open(row.clinicId, row.id, row).verifyToken;
      } catch {
        throw invalidSubscription();
      }
      if (!matches(token, storedToken)) throw invalidSubscription();
      const after = this.callback(row, config.appId, this.now().toISOString());
      tx.update(this.connections.ref(row.clinicId), {
        callbackVerifiedAt: after.callbackVerifiedAt,
        callbackAppId: after.callbackAppId,
        connectionStatus: after.connectionStatus,
        subscriptionStatus:
          row.subscriptionStatus === 'SUBSCRIBED'
            ? 'SUBSCRIBED'
            : 'CALLBACK_VERIFIED',
        updatedAt: this.now().toISOString(),
      });
      tx.create(
        this.db.doc(`clinics/${row.clinicId}/auditLogs/${randomUUID()}`),
        {
          action: 'WHATSAPP_CALLBACK_VERIFIED',
          actorType: 'SYSTEM',
          actorUserId: null,
          clinicId: row.clinicId,
          entityType: 'WHATSAPP_CONNECTION',
          entityId: row.id,
          appId: config.appId,
          callbackVerifiedAt: after.callbackVerifiedAt,
          createdAt: this.now().toISOString(),
        },
      );
    });
    return challenge;
  }

  async ingest(rawBody: unknown, signature: unknown) {
    const config = this.configuration();
    if (!Buffer.isBuffer(rawBody))
      throw connectionError(
        401,
        'INVALID_WEBHOOK_SIGNATURE',
        'The webhook signature is invalid.',
      );
    if (rawBody.length > 256 * 1024)
      throw connectionError(
        413,
        'PAYLOAD_TOO_LARGE',
        'The webhook payload is too large.',
      );
    if (
      typeof signature !== 'string' ||
      !verifyMetaWebhookSignature(config.appSecret, rawBody, signature)
    )
      throw connectionError(
        401,
        'INVALID_WEBHOOK_SIGNATURE',
        'The webhook signature is invalid.',
      );
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8')) as unknown;
    } catch {
      throw invalidPayload();
    }
    if (
      payload === null ||
      typeof payload !== 'object' ||
      Array.isArray(payload)
    )
      throw invalidPayload();
    const events = parseMetaWebhook(payload);
    const unique = new Map<string, ReturnType<typeof serializeProviderEvent>>();
    for (const event of events) {
      if (
        !/^\d{1,32}$/.test(event.phoneNumberId) ||
        !event.providerEventId.length ||
        event.providerEventId.length > 512
      )
        throw invalidPayload();
      const normalized = serializeProviderEvent(event),
        before = unique.get(event.providerEventId);
      if (before && JSON.stringify(before) !== JSON.stringify(normalized))
        throw invalidPayload();
      unique.set(event.providerEventId, normalized);
    }
    if (
      unique.size > 100 ||
      new Set(events.map((e) => e.phoneNumberId)).size > 25
    )
      throw connectionError(
        413,
        'WEBHOOK_BATCH_LIMIT',
        'The webhook batch is too large.',
      );
    if (!unique.size)
      return { accepted: true as const, duplicateCount: 0, enqueuedCount: 0 };
    return conditionalTransaction(
      this.db,
      async (tx) => {
        const resolver = new FirebaseWebhookDestinationResolver(
          this.db,
          this.connections,
        );
        const currentConnections = new Map<
          string,
          z.infer<typeof nativeWhatsAppConnectionSchema>
        >();
        const writes: (() => void)[] = [],
          at = this.now().toISOString();
        let duplicateCount = 0,
          enqueuedCount = 0;
        for (const [eventKey, data] of unique) {
          const phone = z.string().parse(data.phoneNumberId);
          const id = nativeWebhookKey(eventKey),
            ref = this.db.doc('whatsappWebhookEvents/' + id),
            existing = await tx.get(ref);
          if (existing.exists) {
            const stored = webhookRecordSchema.safeParse(existing.data());
            if (
              !stored.success ||
              stored.data.id !== id ||
              stored.data.eventKey !== eventKey ||
              stored.data.phoneNumberId !== phone ||
              stored.data.appId !== config.appId ||
              (stored.data.payloadJson !== null &&
                stored.data.payloadJson.type !== data.type)
            )
              throw invalidPayload();
            duplicateCount++;
            continue;
          }
          const typed = parseStoredProviderEvent(data);
          const candidates: ['provider' | 'message', string][] = [
            [
              'provider',
              typed.type === 'INBOUND_MESSAGE'
                ? typed.providerEventId
                : typed.providerMessageId,
            ],
          ];
          if (typed.type === 'MESSAGE_STATUS' && typed.clientCorrelationId)
            candidates.push(['message', typed.clientCorrelationId]);
          let purged = false;
          for (const [kind, value] of candidates) {
            const tombstone = await tx.get(
              this.db.doc(
                'whatsappPurgedMessages/' +
                  purgedTransportKey(config.appId, phone, kind, value),
              ),
            );
            if (!tombstone.exists) continue;
            const saved = purgedTransportSchema.safeParse(tombstone.data());
            if (
              !saved.success ||
              saved.data.providerAppId !== config.appId ||
              saved.data.phoneNumberId !== phone ||
              saved.data.kind !== kind ||
              saved.data.value !== value
            )
              throw connectionInconsistent();
            purged = true;
          }
          if (purged) {
            duplicateCount++;
            continue;
          }
          const dest = await resolver.resolve(tx, typed, config.appId);
          const clinicDoc = await tx.get(
            this.db.doc('clinics/' + dest.clinicId),
          );
          const clinicPurge: unknown = clinicDoc.data()?.purgeJobId;
          const contact = await tx.get(
            this.db.doc(
              `clinics/${dest.clinicId}/purgingContacts/${purgingContactKey(dest.clinicId, typed.type === 'INBOUND_MESSAGE' ? typed.fromE164 : typed.recipientE164)}`,
            ),
          );
          if (contact.exists || clinicPurge !== undefined) {
            const gate = contact.exists
              ? purgingContactSchema.parse(contact.data())
              : null;
            const jobId = gate?.jobId ?? z.uuid().parse(clinicPurge);
            const job = purgeJobSchema.parse(
              (await tx.get(this.db.doc('recordPurgeJobs/' + jobId))).data(),
            );
            if (
              job.id !== jobId ||
              job.clinicId !== dest.clinicId ||
              (gate
                ? gate.clinicId !== dest.clinicId ||
                  job.resource !== 'patients' ||
                  job.targetId !== gate.patientId
                : job.resource !== 'clinics')
            )
              throw connectionInconsistent();
            const apply = await preparePurgedTransport(this.db, tx, {
              clinicId: dest.clinicId,
              providerAppId: config.appId,
              phoneNumberId: phone,
              kind: 'provider',
              value:
                typed.type === 'INBOUND_MESSAGE'
                  ? typed.providerEventId
                  : typed.providerMessageId,
              messageId:
                typed.type === 'MESSAGE_STATUS'
                  ? (typed.clientCorrelationId ?? null)
                  : null,
              jobId,
              createdAt: at,
            });
            writes.push(apply);
            duplicateCount++;
            continue;
          }
          const suppressionReason =
            data.type !== 'INBOUND_MESSAGE'
              ? null
              : dest.disabled
                ? 'CONNECTION_DISABLED'
                : !dest.active
                  ? 'CLINIC_INACTIVE'
                  : null;
          const record = webhookRecordSchema.parse({
            id,
            provider: 'META',
            appId: config.appId,
            eventKey,
            phoneNumberId: phone,
            processingLane: (() => {
              const typed = parseStoredProviderEvent(data);
              return scopedMessageKey(
                dest.clinicId,
                phone,
                typed.type === 'INBOUND_MESSAGE'
                  ? typed.fromE164
                  : typed.recipientE164,
              );
            })(),
            clinicId: dest.clinicId,
            connectionId: dest.connectionId,
            connectionRevision: dest.connectionRevision,
            routingVerified: dest.verified,
            deliveryRouteKey:
              typed.type === 'MESSAGE_STATUS'
                ? deliveryRouteKey(config.appId, phone, typed.providerMessageId)
                : null,
            payloadHash: digest(rawBody),
            payloadJson: suppressionReason ? null : data,
            processingStatus: suppressionReason ? 'SUPPRESSED' : 'RECEIVED',
            suppressionReason,
            workPending: suppressionReason === null,
            attempts: 0,
            nextAttemptAt: at,
            createdAt: at,
            updatedAt: at,
          });
          if (!suppressionReason) {
            enqueuedCount++;
            if (dest.current && dest.active && !dest.disabled)
              currentConnections.set(dest.current.clinicId, dest.current);
          }
          writes.push(() => {
            tx.create(ref, record);
          });
        }
        for (const row of currentConnections.values())
          writes.push(() => {
            tx.update(this.connections.ref(row.clinicId), {
              lastWebhookAt: at,
            });
          });
        for (const write of writes) write();
        return { accepted: true as const, duplicateCount, enqueuedCount };
      },
      { maxOperations: 1250 },
    );
  }

  /** One bounded page; Firestore delivery plus the minute sweep resume unfinished work. */
  async projectCallback() {
    if (!this.config) return;
    await conditionalTransaction(this.db, async (tx) => {
      const ref = this.db.doc('whatsappCallbackJobs/META'),
        snapshot = await tx.get(ref);
      if (!snapshot.exists) return;
      const job = callbackJobSchema.parse(snapshot.data());
      if (!job.workPending || job.appId !== this.config?.appId) return;
      const stateDoc = await tx.get(this.db.doc('whatsappPlatformState/META'));
      const state = callbackStateSchema.safeParse(stateDoc.data());
      if (
        !state.success ||
        stateDoc.data()?.revision !== job.revision ||
        state.data.appId !== job.appId ||
        state.data.callbackVerifiedAt !== job.callbackVerifiedAt
      )
        return;
      await tx.get(this.accounts.registry());
      let query = this.db
        .collectionGroup('whatsappConnections')
        .orderBy(FieldPath.documentId())
        .limit(50);
      if (job.cursor) query = query.startAfter(this.db.doc(job.cursor));
      const rows = await tx.query(query, this.accounts.registry());
      const plans: (() => void)[] = [];
      let count = 0;
      for (const doc of rows.docs) {
        const row = nativeWhatsAppConnectionSchema.parse(doc.data());
        if (doc.ref.path !== `clinics/${row.clinicId}/whatsappConnections/main`)
          throw connectionInconsistent();
        const clinic = clinicSchema.safeParse(
          (await tx.get(this.db.doc('clinics/' + row.clinicId))).data(),
        );
        if (!clinic.success) throw connectionInconsistent();
        if (
          row.connectionStatus === 'DISABLED' ||
          clinic.data.status !== 'ACTIVE' ||
          clinic.data.deletedAt !== null ||
          row.providerAppId !== job.appId
        )
          continue;
        const after = this.callback(row, job.appId, job.callbackVerifiedAt);
        plans.push(() => {
          tx.update(doc.ref, {
            callbackVerifiedAt: after.callbackVerifiedAt,
            callbackAppId: after.callbackAppId,
            connectionStatus: after.connectionStatus,
          });
        });
        count++;
      }
      for (const plan of plans) plan();
      this.accounts.touch(tx);
      tx.update(ref, {
        cursor: rows.docs.at(-1)?.ref.path ?? job.cursor,
        workPending: rows.size === 50,
        updatedCount: job.updatedCount + count,
        nextAttemptAt: this.now().toISOString(),
        updatedAt: this.now().toISOString(),
      });
    });
  }
  private callback(
    row: z.infer<typeof nativeWhatsAppConnectionSchema>,
    appId: string,
    at: string,
  ) {
    return {
      ...row,
      callbackVerifiedAt: at,
      callbackAppId: appId,
      connectionStatus:
        row.operationId === null &&
        row.signupSessionId === null &&
        !row.providerReviewRequired &&
        row.providerAppId === appId &&
        row.credentialsStatus === 'VALIDATED' &&
        row.assetsStatus === 'VALIDATED' &&
        row.phoneRegistrationStatus === 'REGISTERED' &&
        row.subscriptionStatus === 'SUBSCRIBED'
          ? ('CONNECTED' as const)
          : row.connectionStatus,
    };
  }
  private configuration() {
    if (!this.config)
      throw connectionError(
        503,
        'WHATSAPP_WEBHOOK_NOT_CONFIGURED',
        'WhatsApp webhook services are not configured.',
      );
    return this.config;
  }
}
