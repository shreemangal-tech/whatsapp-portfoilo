import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { MessagingProviderError, type MarkReadInput } from '@clinic/whatsapp';
import { FirebaseReadReceiptWorker } from '../src/whatsapp/read-receipt-worker.service.js';
import { readReceiptSchema } from '../src/whatsapp/read-receipt-records.js';
import { nativeWebhookKey } from '../src/whatsapp/webhook.service.js';
import { setup } from './helpers/patient-appointment-fixture.js';
import { db, fixture, edit } from './helpers/whatsapp-fixture.js';

async function configured() {
  const s = await setup();
  const markRead = vi
    .fn<(input: MarkReadInput) => Promise<void>>()
    .mockResolvedValue();
  const worker = new FirebaseReadReceiptWorker(
    db,
    s.bots.connections,
    { markRead },
    s.bots.appId,
    s.now,
  );
  const ref = db.doc('whatsappReadReceiptJobs/' + s.source.id);
  const read = async () => readReceiptSchema.parse((await ref.get()).data());
  return { ...s, worker, markRead, ref, read };
}

describe('durable provider read acknowledgements', () => {
  it('stages minimal identity atomically with inbound processing and claims duplicate triggers once', async () => {
    const s = await configured(),
      initial = await s.read();
    expect(initial).toMatchObject({
      id: s.source.id,
      clinicId: s.c.clinicId,
      messageId: s.source.messageId,
      status: 'PENDING',
      attempts: 0,
    });
    expect(JSON.stringify(initial)).not.toContain('Synthetic confirmed action');
    expect(JSON.stringify(initial)).not.toContain('accessToken');
    await s.processor.run(s.source.id);
    await Promise.all(
      Array.from({ length: 6 }, () => s.worker.run(s.source.id)),
    );
    expect(s.markRead).toHaveBeenCalledTimes(1);
    expect(s.markRead.mock.calls[0]?.[0]).toMatchObject({
      providerMessageId: initial.providerMessageId,
      connection: { phoneNumberId: initial.phoneNumberId },
    });
    expect(await s.read()).toMatchObject({
      status: 'SUCCEEDED',
      attempts: 1,
      workPending: false,
      leaseId: null,
    });
    expect(
      (await db.doc('whatsappAutomationJobs/' + s.source.id).get()).data()
        ?.status,
    ).toBe('PENDING');
    expect((await s.col('appointments').get()).empty).toBe(true);
  });

  it('acknowledges HUMAN-mode inbound messages without staging a bot reply', async () => {
    const s = await configured(),
      row = await s.read();
    await s
      .col('conversations')
      .doc(s.source.conversationId)
      .update({ mode: 'HUMAN' });
    const providerId = 'wamid.human-read.' + randomUUID();
    const raw = Buffer.from(
      JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: row.phoneNumberId },
                  messages: [
                    {
                      id: providerId,
                      from: '14155550101',
                      timestamp: String(Math.floor(s.now().getTime() / 1000)),
                      type: 'text',
                      text: { body: 'Synthetic human message' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    );
    await s.webhooks.ingest(raw, s.signWebhook(raw));
    const id = nativeWebhookKey(providerId);
    await s.processor.run(id);
    await s.worker.run(id);
    expect(
      (await db.doc('whatsappReadReceiptJobs/' + id).get()).data()?.status,
    ).toBe('SUCCEEDED');
    expect((await db.doc('whatsappAutomationJobs/' + id).get()).exists).toBe(
      false,
    );
    expect(
      (await s.col('conversations').doc(s.source.conversationId).get()).data()
        ?.mode,
    ).toBe('HUMAN');
  });

  it.each(['known rejection', 'unknown response'] as const)(
    'retries an idempotent acknowledgement after a %s',
    async (kind) => {
      const s = await configured();
      s.markRead.mockRejectedValueOnce(
        kind === 'known rejection'
          ? new MessagingProviderError(
              'PROVIDER_RATE_LIMITED',
              'Synthetic rejection',
              true,
            )
          : new Error('Synthetic private lost-response detail'),
      );
      await s.worker.run(s.source.id);
      const retry = await s.read();
      expect(retry).toMatchObject({
        status: 'PENDING',
        attempts: 1,
        workPending: true,
      });
      expect(JSON.stringify(retry)).not.toContain('private lost-response');
      await s.worker.run(s.source.id);
      expect(s.markRead).toHaveBeenCalledTimes(1);
      s.advance(Date.parse(retry.nextAttemptAt) - s.now().getTime());
      await s.worker.run(s.source.id);
      expect(await s.read()).toMatchObject({
        status: 'SUCCEEDED',
        attempts: 2,
        failureCode: null,
      });
      expect(s.markRead.mock.calls[0]?.[0].providerMessageId).toBe(
        s.markRead.mock.calls[1]?.[0].providerMessageId,
      );
    },
  );

  it('keeps permanent provider rejection visible and does not repeat it', async () => {
    const s = await configured();
    s.markRead.mockRejectedValueOnce(
      new MessagingProviderError(
        'PROVIDER_AUTHENTICATION_FAILED',
        'Synthetic rejection',
        false,
      ),
    );
    await s.worker.run(s.source.id);
    await s.worker.run(s.source.id);
    expect(await s.read()).toMatchObject({
      status: 'FAILED',
      workPending: false,
      failureCode: 'PROVIDER_AUTHENTICATION_FAILED',
    });
    expect(s.markRead).toHaveBeenCalledTimes(1);
    expect(
      (await s.col('messages').doc(s.source.messageId).get()).data()?.status,
    ).toBe('RECEIVED');
  });

  it('recovers an expired lease by repeating only the same idempotent operation', async () => {
    const s = await configured();
    const expired = new Date(s.now().getTime() - 1).toISOString();
    await s.ref.update({
      status: 'DISPATCHING',
      attempts: 1,
      leaseId: randomUUID(),
      leaseUntil: expired,
      nextAttemptAt: expired,
    });
    await s.worker.run(s.source.id);
    expect(await s.read()).toMatchObject({ status: 'SUCCEEDED', attempts: 2 });
    expect(s.markRead).toHaveBeenCalledTimes(1);
  });

  it('does not steal a live lease even if its retry timestamp is inconsistent', async () => {
    const s = await configured();
    await s.ref.update({
      status: 'DISPATCHING',
      attempts: 1,
      leaseId: randomUUID(),
      leaseUntil: new Date(s.now().getTime() + 60000).toISOString(),
    });
    await s.worker.run(s.source.id);
    expect(s.markRead).not.toHaveBeenCalled();
    expect((await s.read()).status).toBe('DISPATCHING');
  });

  it('stops after five transport attempts', async () => {
    const s = await configured();
    s.markRead.mockRejectedValue(
      new Error('Synthetic temporary network failure'),
    );
    for (let attempt = 0; attempt < 5; attempt++) {
      await s.worker.run(s.source.id);
      s.advance(Date.parse((await s.read()).nextAttemptAt) - s.now().getTime());
    }
    await s.worker.run(s.source.id);
    expect(await s.read()).toMatchObject({
      status: 'FAILED',
      workPending: false,
      attempts: 5,
    });
    expect(s.markRead).toHaveBeenCalledTimes(5);
  });

  it('rejects a different clinic identity before using its credentials or changing its data', async () => {
    const s = await configured(),
      other = await fixture();
    const foreignRef = db.doc('clinics/' + other.clinicId),
      before = (await foreignRef.get()).data();
    await s.ref.update({ clinicId: other.clinicId });
    await s.worker.run(s.source.id);
    expect(await s.read()).toMatchObject({
      status: 'FAILED',
      failureCode: 'READ_RECEIPT_SOURCE_INVALID',
    });
    expect((await foreignRef.get()).data()).toEqual(before);
    expect(s.markRead).not.toHaveBeenCalled();
  });

  it.each(['clinic', 'connection', 'message', 'routing'] as const)(
    'rejects current %s authority changes',
    async (change) => {
      const s = await configured();
      if (change === 'clinic') await s.root.update({ status: 'SUSPENDED' });
      if (change === 'connection')
        await edit(s.c, { phoneNumberId: '999999999999' });
      if (change === 'message')
        await s
          .col('messages')
          .doc(s.source.messageId)
          .update({ providerMessageId: 'wamid.foreign.' + randomUUID() });
      if (change === 'routing')
        await db
          .doc('whatsappWebhookEvents/' + s.source.id)
          .update({ routingVerified: false });
      await s.worker.run(s.source.id);
      expect((await s.read()).status).toBe('FAILED');
      expect(s.markRead).not.toHaveBeenCalled();
    },
  );

  it('records disabled provider configuration without losing the received message', async () => {
    const s = await configured();
    const worker = new FirebaseReadReceiptWorker(
      db,
      s.bots.connections,
      null,
      s.bots.appId,
      s.now,
    );
    await worker.run(s.source.id);
    expect(await s.read()).toMatchObject({
      status: 'PENDING',
      workPending: true,
      attempts: 1,
      failureCode: 'WHATSAPP_PROVIDER_UNAVAILABLE',
    });
    expect(
      (await s.col('messages').doc(s.source.messageId).get()).data()?.status,
    ).toBe('RECEIVED');
  });

  it('recovers due durable work independently of processing a new webhook', async () => {
    const s = await configured();
    await s.worker.drain();
    expect((await s.read()).status).toBe('SUCCEEDED');
  });
});
