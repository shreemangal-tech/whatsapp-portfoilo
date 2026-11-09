import { randomBytes } from 'node:crypto';

import { expect } from 'vitest';
import { sessionMessageContentSchema } from '@clinic/whatsapp';
import { db, access } from './whatsapp-fixture.js';
import { setup } from './patient-appointment-fixture.js';
import { WorkflowGrants } from '../../src/whatsapp/workflow-grants.js';
import { FirebaseBookingWorkflow } from '../../src/whatsapp/booking-workflow.js';
import { FirebaseWorkflowExecutor } from '../../src/whatsapp/workflow-executor.js';
import { WorkflowPrompts } from '../../src/whatsapp/workflow-prompts.js';
import { FirebaseAppointmentWorkflow } from '../../src/whatsapp/appointment-workflow.js';
import { FirebaseConversationWorkflow } from '../../src/whatsapp/conversation-workflow.js';
import { FirebaseInformationWorkflow } from '../../src/whatsapp/information-workflow.js';
import { automationJobSchema } from '../../src/whatsapp/message-records.js';

const key = randomBytes(32);
export async function configured(
  queueMode = false,
  withAppointments = false,
  withInformation = false,
) {
  const s = await setup(queueMode);
  const grants = new WorkflowGrants(key);
  const flow = new FirebaseBookingWorkflow(
    db,
    access,
    s.plans,
    s.entitlements,
    grants,
    s.now,
  );
  const prompts = new WorkflowPrompts(grants, s.now);
  const appointmentWorkflow = new FirebaseAppointmentWorkflow(
    db,
    access,
    s.plans,
    prompts,
    s.now,
  );
  const informationWorkflow = withInformation
    ? new FirebaseInformationWorkflow(db, s.entitlements, prompts, s.now)
    : undefined;
  const conversationWorkflow = new FirebaseConversationWorkflow(
    flow,
    appointmentWorkflow,
    prompts,
    informationWorkflow,
  );
  const executor = new FirebaseWorkflowExecutor(
    db,
    s.bots,
    withAppointments || withInformation ? conversationWorkflow : flow,
    s.now,
    2,
  );
  const read = async (jobId: string) => {
    const job = automationJobSchema.parse(
      (await db.doc('whatsappAutomationJobs/' + jobId).get()).data(),
    );
    if (!job.responseMessageId) throw new Error('TEST_WORKFLOW_REPLY_MISSING');
    return sessionMessageContentSchema.parse(
      (await s.col('messages').doc(job.responseMessageId).get()).data()
        ?.structuredPayload,
    );
  };
  const run = async (jobId: string) => {
    for (let pass = 0; pass < 20; pass++) {
      const result = await executor.run(jobId);
      if (result.status === 'MIGRATING') continue;
      expect(result.status).toBe('PROCESSED');
      return read(jobId);
    }
    throw new Error('TEST_WORKFLOW_MIGRATION_DID_NOT_FINISH');
  };
  const choices = (message: Awaited<ReturnType<typeof read>>) =>
    message.type === 'INTERACTIVE' && message.action.type === 'LIST'
      ? message.action.sections.flatMap((section) => section.rows)
      : [];
  const token = (message: Awaited<ReturnType<typeof read>>, title: string) => {
    const row = choices(message).find(
      (choice) => choice.title === Array.from(title).slice(0, 24).join(''),
    );
    if (!row) throw new Error('TEST_CHOICE_MISSING: ' + title);
    return row.id;
  };
  const send = async (
    content: { text: string } | { actionId: string },
    phone = '14155550101',
  ) => {
    const job = await s.ingest(phone, content);
    return { job, message: await run(job.id) };
  };
  const pick = (
    message: Awaited<ReturnType<typeof read>>,
    title: string,
    phone = '14155550101',
  ) => send({ actionId: token(message, title) }, phone);
  const initial = await run(s.source.id);
  const confirmation = async (
    initialMessage = initial,
    phone = '14155550101',
  ) => {
    const service = await pick(initialMessage, 'Book Appointment', phone);
    const doctor = await pick(service.message, s.service.name, phone);
    const date = await pick(doctor.message, s.doctor.name, phone);
    const time = await pick(date.message, s.day, phone);
    const row = choices(time.message)[0];
    if (!row) throw new Error('TEST_SLOT_REQUIRED');
    return send({ actionId: row.id }, phone);
  };
  return {
    ...s,
    flow,
    appointmentWorkflow,
    conversationWorkflow,
    informationWorkflow,
    executor,
    grants,
    initial,
    confirmation,
    run,
    read,
    choices,
    token,
    send,
    pick,
  };
}
