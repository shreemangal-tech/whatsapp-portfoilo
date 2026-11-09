import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { docPath, idSchema, key, transact } from './shared.js';

const messageSchema = z.object({ id: z.string().min(1).max(1000) });
const envelopeSchema = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              field: z.literal('messages'),
              value: z.object({
                metadata: z.object({ phone_number_id: idSchema }),
                messages: z.array(messageSchema).min(1).max(100),
              }),
            }),
          )
          .max(100),
      }),
    )
    .min(1)
    .max(100),
});
const connectionSchema = z.object({ clinicId: idSchema, active: z.boolean() });
const eventSchema = z.object({
  clinicId: idSchema,
  providerEventId: z.string(),
  state: z.enum(['RECEIVED', 'PROCESSED']),
});

export function verifySignature(
  raw: Buffer,
  signature: string | undefined,
  secret: string,
): boolean {
  if (
    raw.length > 256 * 1024 ||
    !/^sha256=[a-f0-9]{64}$/.test(signature ?? '') ||
    secret.length < 16
  )
    return false;
  const expected = createHmac('sha256', secret).update(raw).digest();
  return timingSafeEqual(
    expected,
    Buffer.from((signature ?? '').slice(7), 'hex'),
  );
}

/** Strict inbound-only Meta fixture adapter. Full legacy parser parity is a later gate. */
export class WebhookSpike {
  constructor(
    private readonly db: Firestore,
    private readonly secret: string,
  ) {}
  async ingest(raw: Buffer, signature?: string): Promise<string[]> {
    if (!verifySignature(raw, signature, this.secret))
      throw new Error('INVALID_SIGNATURE');
    const body: unknown = JSON.parse(raw.toString('utf8'));
    const envelope = envelopeSchema.parse(body);
    const events = envelope.entry.flatMap((e) =>
      e.changes.flatMap((change) =>
        change.value.messages.map((m) => ({
          providerEventId: m.id,
          phoneId: change.value.metadata.phone_number_id,
        })),
      ),
    );
    const unique = [
      ...new Map(
        events.map((e) => [key(['META', e.providerEventId]), e]),
      ).entries(),
    ];
    return transact(this.db, async (tx) => {
      // Complete envelope is all-or-nothing; phone ownership comes only from stored mapping.
      const connections = await tx.getAll(
        ...unique.map(([, e]) => this.db.doc(`phoneLookups/${e.phoneId}`)),
      );
      const saved = await tx.getAll(
        ...unique.map(([id]) => this.db.doc(`providerEvents/${id}`)),
      );
      const resolved = connections.map((s) => connectionSchema.parse(s.data()));
      resolved.forEach((c) => {
        if (!c.active) throw new Error('CONNECTION_DISABLED');
      });
      unique.forEach(([id, event], i) => {
        const connection = resolved[i];
        if (connection === undefined) throw new Error('CONNECTION_NOT_FOUND');
        const existing = saved[i];
        if (existing?.exists === true) {
          if (
            eventSchema.parse(existing.data()).clinicId !== connection.clinicId
          )
            throw new Error('EVENT_OWNER_CONFLICT');
          return;
        }
        tx.create(this.db.doc(`providerEvents/${id}`), {
          clinicId: connection.clinicId,
          providerEventId: event.providerEventId,
          state: 'RECEIVED',
        });
        tx.create(
          this.db.doc(docPath(connection.clinicId, 'webhookJobs', id)),
          { eventId: id, state: 'PENDING' },
        );
      });
      return unique.map(([id]) => id);
    });
  }

  async process(id: string, fail = false): Promise<void> {
    await transact(this.db, async (tx) => {
      const ref = this.db.doc(`providerEvents/${idSchema.parse(id)}`);
      const event = eventSchema.parse((await tx.get(ref)).data());
      if (event.state === 'PROCESSED') return;
      const conversation = await tx.get(
        this.db.doc(docPath(event.clinicId, 'conversations', 'poc')),
      );
      tx.create(this.db.doc(docPath(event.clinicId, 'messages', id)), {
        providerMessageId: event.providerEventId,
        direction: 'INBOUND',
      });
      if (conversation.data()?.mode !== 'HUMAN') {
        tx.create(this.db.doc(docPath(event.clinicId, 'outbox', id)), {
          state: 'PENDING',
          sourceEventId: id,
        });
      }
      tx.update(ref, { state: 'PROCESSED' });
      tx.update(this.db.doc(docPath(event.clinicId, 'webhookJobs', id)), {
        state: 'DONE',
      });
      if (fail) throw new Error('INJECTED_FUNCTION_FAILURE');
    });
  }

  async recover(clinicId: string): Promise<void> {
    // Bounded local recovery pass. Production needs cursor/checkpoint scheduler.
    const jobs = await this.db
      .collection(`clinics/${idSchema.parse(clinicId)}/webhookJobs`)
      .where('state', '==', 'PENDING')
      .limit(100)
      .get();
    for (const job of jobs.docs) await this.process(job.id);
  }
}
