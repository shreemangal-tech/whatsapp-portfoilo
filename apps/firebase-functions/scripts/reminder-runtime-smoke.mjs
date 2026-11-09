import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import process from 'node:process';
import { getApps, deleteApp } from 'firebase-admin/app';

/** Exercise the exported Scheduler handler against isolated emulator persistence. */
export async function reminderRuntimeSmoke(db, clinicId, sourceAppointmentId) {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8280');
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9299');
  process.env.FUNCTIONS_EMULATOR = 'true';
  process.env.GCLOUD_PROJECT = 'demo-clinic-firebase-backend';
  const { appointmentReminderDispatch } = await import('../dist/index.js');
  const aid = randomUUID(),
    id = randomUUID(),
    at = new Date().toISOString();
  const root = db.doc('clinics/' + clinicId);
  const appointment = root.collection('appointments').doc(aid);
  const source = (
    await root.collection('appointments').doc(sourceAppointmentId).get()
  ).data();
  assert.ok(source);
  const startAt = new Date(Date.now() + 3600000).toISOString();
  const scheduledFor = new Date(Date.parse(startAt) - 86400000).toISOString();
  const key = createHash('sha256')
    .update(JSON.stringify([aid, '24_HOUR', scheduledFor]))
    .digest('hex');
  const reminder = root.collection('reminders').doc(key);
  const notification = db.doc('appointmentNotificationJobs/' + id);
  try {
    await appointment.create({
      ...source,
      id: aid,
      startAt,
      endAt: new Date(Date.parse(startAt) + 1800000).toISOString(),
      bookingReference: 'SMOKE-' + randomUUID(),
      createdAt: at,
      updatedAt: at,
    });
    await reminder.create({
      id,
      clinicId,
      appointmentId: aid,
      reminderType: '24_HOUR',
      scheduledFor,
      status: 'SCHEDULED',
      attempts: 0,
      lastError: null,
      messageId: null,
      providerMessageId: null,
      notificationId: null,
      createdAt: at,
      updatedAt: at,
    });
    await appointmentReminderDispatch.run({
      scheduleTime: at,
      jobName: 'synthetic-reminder-runtime-smoke',
    });
    const job = (await notification.get()).data();
    assert.equal(job?.source.type, 'REMINDER');
    assert.equal(job?.source.reminderKey, key);
    assert.equal(job?.status, 'FAILED');
    assert.equal(job?.lastError, 'WHATSAPP_CONNECTION_UNAVAILABLE');
    assert.equal(job?.workPending, true);
    assert.equal(job?.grantId, null);
    assert.equal(job?.encryptedToken, null);
    assert.equal(
      (await reminder.get()).data()?.lastError,
      'WHATSAPP_CONNECTION_UNAVAILABLE',
    );
  } finally {
    await notification.delete();
    await root.collection('appointmentNotificationState').doc(aid).delete();
    await reminder.delete();
    await appointment.delete();
    await db.doc('reminderDispatchState/sweep').delete();
    const native = getApps().find((app) => app.name === 'clinic-native');
    if (native) await deleteApp(native);
  }
}
