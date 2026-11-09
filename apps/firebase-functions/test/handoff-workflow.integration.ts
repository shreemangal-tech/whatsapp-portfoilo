import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { conditionalTransaction } from '@clinic/firestore';
import { MessagingProviderError, type SendTextInput } from '@clinic/whatsapp';
import { configured } from './helpers/workflow-fixture.js';
import { db, access, edit } from './helpers/whatsapp-fixture.js';
import { FirebaseConversationControlService } from '../src/whatsapp/conversation-control.service.js';
import { FirebaseOutboundService } from '../src/whatsapp/outbound.service.js';
import { FirebaseOutboundWorker } from '../src/whatsapp/outbound-worker.service.js';
import { handoffAcknowledgement } from '../src/whatsapp/handoff.js';
import { nativeConversationSchema } from '../src/whatsapp/message-records.js';

async function setup() {
  const s = await configured(false, true, true);
  const service = new FirebaseOutboundService(
    db,
    access,
    s.bots.connections,
    s.bots.appId,
    true,
    s.now,
    undefined,
    s.bots,
  );
  const sendText = vi
    .fn<(input: SendTextInput) => Promise<{ providerMessageId: string }>>()
    .mockResolvedValue({ providerMessageId: 'wamid.handoff.' + randomUUID() });
  const sendInteractive = vi.fn().mockResolvedValue({
    providerMessageId: 'wamid.handoff-menu.' + randomUUID(),
  });
  const worker = new FirebaseOutboundWorker(service, {
    sendText,
    sendInteractive,
  });
  const controls = new FirebaseConversationControlService(db, access, s.now);
  const conversation = s.col('conversations').doc(s.source.conversationId);
  const handoff = () => s.pick(s.initial, 'Talk to Reception');
  const job = async (id: string) =>
    (await db.doc('whatsappOutboundJobs/' + id).get()).data();
  const change = (mode: 'HUMAN' | 'BOT') =>
    controls.changeMode(
      s.c.actor,
      s.c.clinicId,
      s.source.conversationId,
      mode,
      {},
    );
  return {
    ...s,
    service,
    sendText,
    sendInteractive,
    worker,
    controls,
    conversation,
    handoff,
    job,
    change,
  };
}

describe('patient reception handoff', () => {
  it('atomically requests unassigned reception with one SYSTEM acknowledgement and patient audit', async () => {
    const s = await setup(),
      before = nativeConversationSchema.parse(
        (await s.conversation.get()).data(),
      );
    const result = await s.handoff();
    expect(result.message).toEqual({
      type: 'TEXT',
      text: handoffAcknowledgement,
    });
    const after = nativeConversationSchema.parse(
      (await s.conversation.get()).data(),
    );
    expect(after).toMatchObject({
      mode: 'HUMAN',
      botState: 'HANDOFF',
      takenOverAt: null,
      takenOverByUserId: null,
      handoffRequestedAt: s.now().toISOString(),
    });
    expect(after.automationEpoch).not.toBe(before.automationEpoch);
    const source = (
      await db.doc('whatsappAutomationJobs/' + result.job.id).get()
    ).data();
    const id = source?.responseMessageId as string;
    expect(source).toMatchObject({ status: 'PROCESSED', workPending: false });
    expect(await s.job(id)).toMatchObject({
      origin: { type: 'AUTOMATION', purpose: 'HANDOFF' },
      actor: null,
      automationEpoch: after.automationEpoch,
    });
    expect((await s.col('messages').doc(id).get()).data()).toMatchObject({
      senderType: 'SYSTEM',
      sentByUserId: null,
      textBody: handoffAcknowledgement,
    });
    const audits = (
      await s
        .col('auditLogs')
        .where('action', '==', 'CONVERSATION_HANDOFF_REQUESTED')
        .get()
    ).docs;
    expect(audits).toHaveLength(1);
    expect(audits[0]?.data()).toMatchObject({
      actorType: 'PATIENT',
      actorUserId: null,
      entityId: s.source.conversationId,
    });
    const rootReplyId = (
      await db.doc('whatsappAutomationJobs/' + s.source.id).get()
    ).data()?.responseMessageId as string;
    await s.worker.run(rootReplyId);
    expect(await s.job(rootReplyId)).toMatchObject({
      status: 'FAILED',
      failureCode: 'CONVERSATION_MODE_CHANGED',
    });
    expect(s.sendText).not.toHaveBeenCalled();
    expect(s.sendInteractive).not.toHaveBeenCalled();
    await Promise.all([s.worker.run(id), s.worker.run(id)]);
    expect(s.sendText).toHaveBeenCalledTimes(1);
    expect(await s.job(id)).toMatchObject({
      status: 'SUCCEEDED',
      workPending: false,
    });
    const sent = await s.job(id);
    const raw = Buffer.from(
      JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: sent?.phoneNumberId as string },
                  statuses: [
                    {
                      id: sent?.providerMessageId as string,
                      status: 'delivered',
                      timestamp: String(Math.floor(s.now().getTime() / 1000)),
                      recipient_id: '14155550101',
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
    const callbacks = await db
      .collection('whatsappWebhookEvents')
      .where('clinicId', '==', s.c.clinicId)
      .get();
    for (const callback of callbacks.docs) await s.processor.run(callback.id);
    expect((await s.col('messages').doc(id).get()).data()).toMatchObject({
      status: 'DELIVERED',
      senderType: 'SYSTEM',
    });
    expect(await s.executor.run(result.job.id)).toMatchObject({
      status: 'SETTLED',
    });
    expect(
      (
        await s
          .col('auditLogs')
          .where('action', '==', 'CONVERSATION_HANDOFF_REQUESTED')
          .get()
      ).size,
    ).toBe(1);
  });

  it.each(['reception', 'human', 'agent', 'talk to reception'])(
    'accepts the global %s text intent while reviewing a booking',
    async (text) => {
      const s = await setup();
      const confirm = await s.confirmation();
      await s.send({ text });
      expect((await s.conversation.get()).data()?.mode).toBe('HUMAN');
      expect((await s.col('appointments').get()).empty).toBe(true);
      const stale = await s
        .ingest('14155550101', {
          actionId: s.token(confirm.message, 'Confirm booking'),
        })
        .catch((error: unknown) => error);
      expect(stale).toBeInstanceOf(Error);
      expect((await s.col('appointments').get()).empty).toBe(true);
      expect(
        (
          await db
            .collection('whatsappWebhookEvents')
            .where('clinicId', '==', s.c.clinicId)
            .where('automationBlockedReason', '==', 'HUMAN_MODE')
            .get()
        ).size,
      ).toBe(1);
    },
  );

  it('suppresses already projected BOT work and stores later HUMAN messages without another workflow reply', async () => {
    const s = await setup();
    const request = await s.ingest('14155550101', {
      actionId: s.token(s.initial, 'Talk to Reception'),
    });
    const waiting = await s.ingest('14155550101', { text: 'menu' });
    await s.run(request.id);
    expect(await s.executor.run(waiting.id)).toMatchObject({
      status: 'SUPPRESSED',
    });
    const count = (
      await s.col('messages').where('direction', '==', 'OUTBOUND').get()
    ).size;
    await expect(s.ingest('14155550101', { text: 'hello' })).rejects.toThrow(
      'TEST_PATIENT_SOURCE_REQUIRED',
    );
    expect(
      (await s.col('messages').where('direction', '==', 'OUTBOUND').get()).size,
    ).toBe(count);
    expect(
      (await s.col('messages').where('textBody', '==', 'hello').get()).size,
    ).toBe(1);
    expect(
      (
        await db
          .collection('whatsappWebhookEvents')
          .where('clinicId', '==', s.c.clinicId)
          .where('automationBlockedReason', '==', 'HUMAN_MODE')
          .get()
      ).size,
    ).toBe(1);
  });

  it.each(['HUMAN', 'BOT'] as const)(
    'rejects an unsent acknowledgement after an explicit staff %s action',
    async (mode) => {
      const s = await setup(),
        result = await s.handoff();
      const id = (
        await db.doc('whatsappAutomationJobs/' + result.job.id).get()
      ).data()?.responseMessageId as string;
      await s.change(mode);
      await s.worker.run(id);
      expect(s.sendText).not.toHaveBeenCalled();
      expect(await s.job(id)).toMatchObject({
        status: 'FAILED',
        failureCode: 'CONVERSATION_MODE_CHANGED',
      });
    },
  );

  it.each(['patient', 'clinic', 'window', 'connection'])(
    'rechecks current %s authority before sending the SYSTEM acknowledgement',
    async (change) => {
      const s = await setup(),
        result = await s.handoff();
      const id = (
        await db.doc('whatsappAutomationJobs/' + result.job.id).get()
      ).data()?.responseMessageId as string;
      if (change === 'patient')
        await s
          .col('patients')
          .doc((await s.conversation.get()).data()?.patientId as string)
          .update({ status: 'INACTIVE' });
      if (change === 'clinic') await s.root.update({ status: 'SUSPENDED' });
      if (change === 'window') s.advance(25 * 3600000);
      if (change === 'connection')
        await edit(s.c, {
          businessAccountName: 'Synthetic changed connection',
        });
      await s.worker.run(id);
      expect(s.sendText).not.toHaveBeenCalled();
      expect(await s.job(id)).toMatchObject({
        status: 'FAILED',
        attempts: 0,
        workPending: false,
      });
    },
  );

  it('rolls back the handoff and acknowledgement if their shared commit fails', async () => {
    const s = await setup(),
      before = nativeConversationSchema.parse(
        (await s.conversation.get()).data(),
      );
    const source = await s.ingest('14155550101', { text: 'human' });
    const prepare = s.bots.prepare.bind(s.bots);
    const spy = vi
      .spyOn(s.bots, 'prepare')
      .mockImplementation(async (...args) => {
        const plan = await prepare(...args);
        return {
          ...plan,
          apply: () => {
            plan.apply();
            throw new Error('SYNTHETIC_HANDOFF_COMMIT_FAILURE');
          },
        };
      });
    try {
      await expect(s.executor.run(source.id)).rejects.toThrow(
        'SYNTHETIC_HANDOFF_COMMIT_FAILURE',
      );
    } finally {
      spy.mockRestore();
    }
    expect((await s.conversation.get()).data()).toMatchObject({
      mode: 'BOT',
      automationEpoch: before.automationEpoch,
    });
    expect((await s.bots.ref(source.id).get()).exists).toBe(false);
    expect(
      (await db.doc('whatsappAutomationJobs/' + source.id).get()).data()
        ?.status,
    ).toBe('PENDING');
    await s.run(source.id);
    expect((await s.conversation.get()).data()?.mode).toBe('HUMAN');
  });

  it('rejects foreign and expired signed choices without switching to HUMAN', async () => {
    const s = await setup(),
      other = await setup();
    await s.send({ actionId: other.token(other.initial, 'Talk to Reception') });
    expect((await s.conversation.get()).data()?.mode).toBe('BOT');
    s.advance(31 * 60000);
    await s.pick(s.initial, 'Talk to Reception');
    expect((await s.conversation.get()).data()?.mode).toBe('BOT');
    expect((await other.conversation.get()).data()?.mode).toBe('BOT');
  });

  it('does not allow arbitrary SYSTEM text or relabel a BOT receipt as a handoff acknowledgement', async () => {
    const s = await setup();
    await expect(
      conditionalTransaction(db, async (tx) => {
        await s.bots.prepare(
          tx,
          s.c.clinicId,
          s.source.id,
          { type: 'TEXT', text: 'arbitrary' },
          'HANDOFF',
        );
      }),
    ).rejects.toMatchObject({ code: 'AUTOMATION_REPLY_INVALID' });
    const result = await s.handoff();
    const id = (
      await db.doc('whatsappAutomationJobs/' + result.job.id).get()
    ).data()?.responseMessageId as string;
    await db
      .doc('whatsappOutboundJobs/' + id)
      .update({ 'origin.purpose': 'REPLY' });
    await expect(s.worker.run(id)).rejects.toMatchObject({
      code: 'OUTBOUND_DATA_INVALID',
    });
    expect(s.sendText).not.toHaveBeenCalled();
  });

  it('quarantines an unknown transport outcome and never repeats the handoff or acknowledgement', async () => {
    const s = await setup(),
      result = await s.handoff();
    const id = (
      await db.doc('whatsappAutomationJobs/' + result.job.id).get()
    ).data()?.responseMessageId as string;
    s.sendText.mockRejectedValueOnce(
      new MessagingProviderError(
        'PROVIDER_TRANSIENT_FAILURE',
        'Synthetic unknown outcome',
        true,
      ),
    );
    await s.worker.run(id);
    expect(await s.job(id)).toMatchObject({
      status: 'UNCERTAIN',
      workPending: false,
      reviewRequired: true,
    });
    await s.worker.run(id);
    await s.executor.run(result.job.id);
    expect(s.sendText).toHaveBeenCalledTimes(1);
    expect((await s.conversation.get()).data()?.mode).toBe('HUMAN');
  });

  it('retries a known rejected acknowledgement without repeating the HUMAN transition', async () => {
    const s = await setup(),
      result = await s.handoff();
    const id = (
      await db.doc('whatsappAutomationJobs/' + result.job.id).get()
    ).data()?.responseMessageId as string;
    const before = nativeConversationSchema.parse(
      (await s.conversation.get()).data(),
    );
    s.sendText.mockRejectedValueOnce(
      new MessagingProviderError(
        'PROVIDER_RATE_LIMITED',
        'Synthetic known rejection',
        true,
        {
          httpStatus: 429,
          sendOutcome: 'KNOWN_REJECTED',
          retryAfterSeconds: 10,
        },
      ),
    );
    await s.worker.run(id);
    expect(await s.job(id)).toMatchObject({
      status: 'PENDING',
      workPending: true,
      attempts: 1,
    });
    s.advance(11000);
    await s.worker.run(id);
    expect(await s.job(id)).toMatchObject({ status: 'SUCCEEDED', attempts: 2 });
    expect(s.sendText).toHaveBeenCalledTimes(2);
    expect((await s.conversation.get()).data()).toMatchObject({
      mode: 'HUMAN',
      automationEpoch: before.automationEpoch,
    });
    expect(
      (
        await s
          .col('auditLogs')
          .where('action', '==', 'CONVERSATION_HANDOFF_REQUESTED')
          .get()
      ).size,
    ).toBe(1);
  });

  it('offers a signed reception choice from appointment details without changing the appointment', async () => {
    const s = await setup(),
      confirm = await s.confirmation();
    const booked = await s.pick(confirm.message, 'Confirm booking');
    const list = await s.pick(booked.message, 'My appointments');
    const first = s.choices(list.message)[0];
    if (!first) throw new Error('TEST_UPCOMING_CHOICE_MISSING');
    const details = await s.send({ actionId: first.id });
    const result = await s.pick(details.message, 'Talk to Reception');
    expect(result.message).toMatchObject({
      type: 'TEXT',
      text: handoffAcknowledgement,
    });
    expect((await s.conversation.get()).data()?.mode).toBe('HUMAN');
    const appointments = (await s.col('appointments').get()).docs;
    expect(appointments).toHaveLength(1);
    expect(appointments[0]?.data().status).toBe('CONFIRMED');
  });
});
