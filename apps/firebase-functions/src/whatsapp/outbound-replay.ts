import {
  FieldPath,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import { nativeMessageSchema } from './message-records.js';
import { outboundJobSchema, type OutboundJob } from './outbound-records.js';
import { assertOutboundMessageIdentity } from './outbound-message-identity.js';
import { webhookMetadataSchema } from './webhook-records.js';
import { nativeWebhookKey } from './webhook.service.js';
import { outboundError } from './outbound-errors.js';
import { parseStoredProviderEvent } from '@clinic/whatsapp';

const unavailable = () => outboundError('OUTBOUND_REPLAY_NOT_AVAILABLE');
const invalid = () => outboundError('OUTBOUND_REPLAY_INVALID', 503);
const factSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  clinicId: z.uuid(),
  messageId: z.uuid(),
  conversationId: z.uuid(),
  providerMessageId: z.string(),
  status: z.literal('FAILED'),
  providerStatus: z.string().optional(),
});

/** Minimal signed projection evidence survives raw-payload retention. */
export async function acceptedFailure(
  db: Firestore,
  tx: ConditionalTransaction,
  job: OutboundJob,
) {
  const message = nativeMessageSchema.parse(
    (await tx.get(db.doc(`clinics/${job.clinicId}/messages/${job.id}`))).data(),
  );
  assertOutboundMessageIdentity(job, message);
  if (
    job.status !== 'SUCCEEDED' ||
    job.workPending ||
    job.leaseId !== null ||
    job.leaseUntil !== null ||
    !job.providerMessageId ||
    !job.confirmedAt ||
    message.status !== 'FAILED' ||
    message.outboundSendState !== 'ACKNOWLEDGED' ||
    message.providerMessageId !== job.providerMessageId
  )
    throw unavailable();
  const base = db
    .collection('whatsappDeliveryEvents')
    .where('clinicId', '==', job.clinicId)
    .where('messageId', '==', job.id)
    .where('providerMessageId', '==', job.providerMessageId)
    .where('status', '==', 'FAILED')
    .orderBy(FieldPath.documentId())
    .limit(25);
  let query = base,
    doc: QueryDocumentSnapshot | undefined;
  while (!doc) {
    const page = await tx.gatedSnapshot(
      query,
      db.doc('clinics/' + job.clinicId),
    );
    for (const candidate of page.docs) {
      const fact = factSchema.parse(candidate.data());
      if (fact.id !== candidate.id) throw invalid();
      if (fact.providerStatus !== undefined) {
        if (fact.providerStatus === 'FAILED') doc = candidate;
      } else {
        // Legacy selection is read-only; only the chosen proof enters the commit read set.
        const previewDoc = await db
          .doc('whatsappWebhookEvents/' + fact.id)
          .get();
        // Transport acknowledgements also live in this collection. Legacy ones
        // have no providerStatus and no signed webhook; they are never proof.
        if (!previewDoc.exists) continue;
        const preview = webhookMetadataSchema.parse(previewDoc.data());
        const event =
          preview.payloadJson === null
            ? null
            : parseStoredProviderEvent(preview.payloadJson);
        if (event?.type === 'MESSAGE_STATUS' && event.status === 'FAILED')
          doc = candidate;
      }
      if (doc) break;
    }
    const last = page.docs.at(-1);
    if (doc || page.size < 25 || !last) break;
    query = base.startAfter(last);
  }
  if (!doc) throw unavailable();
  const fact = factSchema.parse(doc.data());
  const source = webhookMetadataSchema.parse(
    (await tx.get(db.doc('whatsappWebhookEvents/' + fact.id))).data(),
  );
  if (
    fact.id !== doc.id ||
    fact.clinicId !== job.clinicId ||
    fact.messageId !== job.id ||
    fact.providerMessageId !== job.providerMessageId ||
    fact.conversationId !== job.conversationId ||
    source.id !== fact.id ||
    nativeWebhookKey(source.eventKey) !== source.id ||
    source.clinicId !== job.clinicId ||
    source.connectionId !== job.connectionId ||
    source.messageId !== job.id ||
    source.appId !== job.providerAppId ||
    source.phoneNumberId !== job.phoneNumberId ||
    source.processingStatus !== 'PROCESSED' ||
    source.suppressionReason !== null ||
    !source.routingVerified
  )
    throw invalid();
  const event =
    source.payloadJson === null
      ? null
      : parseStoredProviderEvent(source.payloadJson);
  if (
    (fact.providerStatus ??
      (event?.type === 'MESSAGE_STATUS' ? event.status : null)) !== 'FAILED'
  )
    throw unavailable();
  if (
    event &&
    (event.type !== 'MESSAGE_STATUS' ||
      event.status !== 'FAILED' ||
      event.providerMessageId !== job.providerMessageId ||
      event.phoneNumberId !== job.phoneNumberId)
  )
    throw invalid();
  return message;
}

/** The original authority stays immutable; only the sending connection revision may be recaptured. */
export async function replayAuthority(
  db: Firestore,
  tx: ConditionalTransaction,
  job: OutboundJob,
  preparing = false,
) {
  if (!job.replay) return undefined;
  const root = outboundJobSchema.parse(
    (
      await tx.get(
        db.doc('whatsappOutboundJobs/' + job.replay.authorityMessageId),
      )
    ).data(),
  );
  const source = outboundJobSchema.parse(
    (
      await tx.get(db.doc('whatsappOutboundJobs/' + job.replay.sourceMessageId))
    ).data(),
  );
  if (
    root.id !== job.replay.authorityMessageId ||
    root.replay ||
    source.id !== job.replay.sourceMessageId ||
    (source.replay?.authorityMessageId ?? source.id) !== root.id ||
    (preparing
      ? source.recoveryMessageId !== undefined
      : source.recoveryMessageId !== job.id)
  )
    throw unavailable();
  for (const key of [
    'clinicId',
    'conversationId',
    'connectionId',
    'providerAppId',
    'phoneNumberId',
    'peerE164',
    'automationEpoch',
  ] as const)
    if (job[key] !== root[key] || source[key] !== root[key]) throw invalid();
  if (
    JSON.stringify(job.origin) !== JSON.stringify(root.origin) ||
    JSON.stringify(job.content) !== JSON.stringify(root.content) ||
    JSON.stringify(job.actor) !== JSON.stringify(root.actor)
  )
    throw invalid();
  const original = nativeMessageSchema.parse(
    (
      await tx.get(db.doc(`clinics/${job.clinicId}/messages/${root.id}`))
    ).data(),
  );
  assertOutboundMessageIdentity(root, original);
  const child = preparing
    ? null
    : nativeMessageSchema.parse(
        (
          await tx.get(db.doc(`clinics/${job.clinicId}/messages/${job.id}`))
        ).data(),
      );
  if (
    child &&
    (child.textBody !== original.textBody ||
      JSON.stringify(child.structuredPayload) !==
        JSON.stringify(original.structuredPayload))
  )
    throw invalid();
  const previous = await acceptedFailure(db, tx, source);
  if (
    previous.textBody !== original.textBody ||
    JSON.stringify(previous.structuredPayload) !==
      JSON.stringify(original.structuredPayload)
  )
    throw invalid();
  return root;
}
