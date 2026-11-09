import assert from 'node:assert/strict';
import process from 'node:process';
import { URLSearchParams } from 'node:url';
import { log } from 'node:console';
import { randomUUID, randomBytes, createHash, createHmac } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { Argon2PasswordHasher } from '@clinic/security';
import { sessionMessageContentSchema } from '@clinic/whatsapp';
import { accountRuntimeSmoke } from './account-runtime-smoke.mjs';
import { inboxRuntimeSmoke } from './inbox-runtime-smoke.mjs';
import { reminderRuntimeSmoke } from './reminder-runtime-smoke.mjs';
async function deleteSyntheticIdentity(uid) {
  try {
    await getAuth(firebase).deleteUser(uid);
  } catch (error) {
    if (error?.code !== 'auth/user-not-found') throw error;
  }
}
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8280');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9299');
const root =
  'http://127.0.0.1:5201/demo-clinic-firebase-backend/asia-south1/api';
for (const [path, status] of [
  ['/health/ready', 200],
  ['/metrics', 401],
  ['/api/v1/platform/record-deletion-jobs/' + randomUUID(), 401],
  ['/api/v1/patient-portal/appointment', 401],
  ['/api/v1/platform/plans', 401],
  ['/api/v1/tenancy/context', 401],
  ['/api/v1/team', 401],
  ['/api/v1/clinics/current', 401],
  ['/api/v1/doctors', 401],
  ['/api/v1/services', 401],
  ['/api/v1/specializations', 401],
  ['/api/v1/availability', 401],
  ['/api/v1/patients', 401],
  ['/api/v1/record-deletion/patients', 401],
  ['/api/v1/platform/record-deletion/patients', 401],
  ['/api/v1/appointments', 401],
  ['/api/v1/doctor/me/schedule', 401],
  ['/api/v1/doctor/me/appointments', 401],
  ['/api/v1/token-queue/sessions', 401],
  ['/api/v1/doctor/me/queue', 401],
  ['/api/v1/whatsapp/connection', 401],
  ['/api/v1/whatsapp/templates/capabilities', 401],
  ['/api/v1/conversations/' + randomUUID() + '/templates', 401],
  [
    '/api/v1/platform/clinics/' +
      randomUUID() +
      '/whatsapp/template-setups/' +
      randomUUID(),
    401,
  ],
  ['/api/v1/platform/clinics/' + randomUUID() + '/whatsapp/templates', 401],
  ['/api/v1/whatsapp/connection/operations/' + randomUUID(), 401],
  [
    '/api/v1/platform/clinics/' +
      randomUUID() +
      '/whatsapp/signup/' +
      randomUUID(),
    401,
  ],
]) {
  const response = await globalThis.fetch(root + path, {
    signal: globalThis.AbortSignal.timeout(25_000),
  });
  assert.equal(response.status, status, path);
}
assert.equal(typeof process.env.METRICS_BEARER_TOKEN, 'string');
const metricsResponse = await globalThis.fetch(root + '/metrics', {
  headers: { Authorization: 'Bearer ' + process.env.METRICS_BEARER_TOKEN },
  signal: globalThis.AbortSignal.timeout(25000),
});
assert.equal(metricsResponse.status, 200);
const metricsText = await metricsResponse.text();
assert.ok(metricsText.includes('clinic_failed_webhook_events'));
assert.equal(metricsText.includes(process.env.METRICS_BEARER_TOKEN), false);
for (const path of [
  '/api/v1/operations/messages/' + randomUUID() + '/replay',
  '/api/v1/operations/reminders/' + randomUUID() + '/replay',
  '/api/v1/operations/retention/run',
  '/api/v1/record-deletion/patients/' + randomUUID() + '/archive',
  '/api/v1/platform/record-deletion/patients/' + randomUUID() + '/archive',
  '/api/v1/platform/record-deletion/patients/' + randomUUID() + '/permanent',
])
  assert.equal(
    (
      await globalThis.fetch(root + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: globalThis.AbortSignal.timeout(25_000),
      })
    ).status,
    401,
  );
const firebase = initializeApp(
  { projectId: 'demo-clinic-firebase-backend' },
  `runtime-smoke-${randomUUID()}`,
);
const db = getFirestore(firebase);
const settingsClinicId = randomUUID();
const settingsClinic = db.doc('clinics/' + settingsClinicId);
const operationClinic = db.doc('clinics/' + randomUUID());
const whatsAppInput = {
  accessToken: 'synthetic-access-' + randomUUID(),
  verifyToken: 'synthetic-verify-' + randomUUID(),
  wabaId: '123456',
  phoneNumberId: BigInt('0x' + randomBytes(10).toString('hex')).toString(),
  displayPhoneNumber: '+14155550100',
};
const siblingWhatsAppInput = {
  ...whatsAppInput,
  accessToken: 'synthetic-access-' + randomUUID(),
  verifyToken: 'synthetic-verify-' + randomUUID(),
  phoneNumberId: BigInt('0x' + randomBytes(10).toString('hex')).toString(),
};
const whatsAppClaims = [
  db.doc(
    'whatsappPhoneClaims/' +
      createHash('sha256').update(whatsAppInput.phoneNumberId).digest('hex'),
  ),
  db.doc(
    'whatsappVerifyClaims/' +
      createHash('sha256').update(whatsAppInput.verifyToken).digest('hex'),
  ),
];
for (const [kind, value] of [
  ['Phone', siblingWhatsAppInput.phoneNumberId],
  ['Verify', siblingWhatsAppInput.verifyToken],
])
  whatsAppClaims.push(
    db.doc(
      `whatsapp${kind}Claims/` +
        createHash('sha256').update(value).digest('hex'),
    ),
  );
const policyJob = db.doc('reminderPolicyJobs/' + settingsClinicId);
const policyAppointment = settingsClinic
  .collection('appointments')
  .doc(randomUUID());
const clinicId = randomUUID();
const staffUid = randomUUID();
const catalogSessionId = randomUUID();
const catalogSession = db.doc('authSessions/' + catalogSessionId);
const staffUser = db.doc(`users/${staffUid}`);
const staffMember = db.doc(`clinics/${clinicId}/members/${staffUid}`);
const staffJob = db.doc(`staffIdentityJobs/${staffUid}`);
const clinic = db.doc(`clinics/${clinicId}`),
  job = db.doc(`entitlementReconciliations/${clinicId}`);
const bot = clinic.collection('messages').doc(),
  manual = clinic.collection('messages').doc(),
  confirmation = clinic.collection('messages').doc(),
  reminder = clinic.collection('reminders').doc();
try {
  await accountRuntimeSmoke(root, firebase);
  const batch = db.batch();
  batch.create(clinic, { entitlementMode: 'RESTRICTED' });
  batch.create(bot, {
    direction: 'OUTBOUND',
    senderType: 'BOT',
    status: 'QUEUED',
    providerMessageId: null,
  });
  batch.create(manual, {
    direction: 'OUTBOUND',
    senderType: 'USER',
    status: 'QUEUED',
    providerMessageId: null,
  });
  batch.create(confirmation, {
    direction: 'OUTBOUND',
    senderType: 'SYSTEM',
    status: 'QUEUED',
    providerMessageId: null,
  });
  batch.create(reminder, { status: 'SCHEDULED' });
  batch.create(job, {
    clinicId,
    revision: randomUUID(),
    status: 'PENDING',
    processedCount: 0,
  });
  await batch.commit();
  const staffBatch = db.batch();
  staffBatch.create(staffUser, {
    profile: {
      id: staffUid,
      email: `${staffUid}@example.invalid`,
      loginId: null,
      name: 'Synthetic runtime staff',
      mustChangePassword: true,
      platformRole: null,
    },
    status: 'ACTIVE',
    validAfterSeconds: 0,
    credentialVersion: 0,
    passwordHash: null,
    emailVerifiedAt: null,
    membershipClinics: [clinicId],
  });
  staffBatch.create(staffMember, {
    id: randomUUID(),
    userId: staffUid,
    role: 'RECEPTIONIST',
    status: 'ACTIVE',
    overrides: [],
    doctorId: null,
  });
  staffBatch.create(staffJob, {
    uid: staffUid,
    status: 'PENDING',
    attempts: 0,
    leaseId: null,
    leaseUntil: null,
    nextAttemptAt: new Date().toISOString(),
    failureCode: null,
  });
  await staffBatch.commit();
  const policyBatch = db.batch();
  const now = new Date().toISOString();
  policyBatch.create(settingsClinic, {
    id: settingsClinicId,
    name: 'Synthetic runtime settings',
    slug: 'smoke-' + settingsClinicId,
    ownerUids: [staffUid],
    whatsappStatus: null,
    createdAt: now,
    status: 'ACTIVE',
    deletedAt: null,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    entitlementMode: 'LEGACY_FULL_ACCESS',
    phone: null,
    email: null,
    addressLine1: null,
    addressLine2: null,
    city: null,
    state: null,
    postalCode: null,
    country: null,
    latitude: null,
    longitude: null,
    defaultBookingHorizonDays: 60,
    defaultLeadTimeMinutes: 60,
    reminder24HourEnabled: true,
    reminder2HourEnabled: true,
    openingHours: [],
    updatedAt: now,
  });
  policyBatch.create(policyAppointment, {
    id: policyAppointment.id,
    clinicId: settingsClinicId,
    status: 'CONFIRMED',
    startAt: new Date(Date.now() + 172800000).toISOString(),
    bookingMode: 'TIME_SLOT',
    tokenQueueSessionId: null,
  });
  policyBatch.create(policyJob, {
    clinicId: settingsClinicId,
    revision: randomUUID(),
    status: 'PENDING',
    cursor: null,
    processedCount: 0,
  });
  await policyBatch.commit();
  const policyDeadline = Date.now() + 25000;
  while (
    (await policyJob.get()).data()?.status !== 'DONE' &&
    Date.now() < policyDeadline
  )
    await delay(250);
  assert.equal(
    (await policyJob.get()).data()?.status,
    'DONE',
    'Settings reminder trigger must finish durable reconciliation',
  );
  const policyReminders = (await settingsClinic.collection('reminders').get())
    .docs;
  assert.equal(policyReminders.length, 2);
  assert.ok(policyReminders.every((doc) => doc.data().status === 'SCHEDULED'));
  // The policy-only fixture has no patient/catalog references. Remove it after
  // verifying the trigger; the journey below creates a complete booking via HTTP.
  const policyCleanup = db.batch();
  policyCleanup.delete(policyAppointment);
  for (const doc of policyReminders) policyCleanup.delete(doc.ref);
  policyCleanup.update(settingsClinic, { _appointmentFence: randomUUID() });
  await policyCleanup.commit();
  const deadline = Date.now() + 25_000;
  while ((await job.get()).data()?.status !== 'DONE' && Date.now() < deadline)
    await delay(250);
  assert.equal(
    (await job.get()).data()?.status,
    'DONE',
    'Firestore trigger must reconcile the queued intent',
  );
  assert.equal((await bot.get()).data()?.status, 'FAILED');
  assert.equal((await manual.get()).data()?.status, 'QUEUED');
  assert.equal((await confirmation.get()).data()?.status, 'QUEUED');
  assert.equal((await reminder.get()).data()?.status, 'CANCELLED');
  const identityDeadline = Date.now() + 25000;
  while (
    (await staffJob.get()).data()?.status !== 'READY' &&
    Date.now() < identityDeadline
  )
    await delay(250);
  assert.equal(
    (await staffJob.get()).data()?.status,
    'READY',
    'Staff identity trigger must finish durable provisioning',
  );
  assert.equal((await getAuth(firebase).getUser(staffUid)).uid, staffUid);
  await staffUser.update({
    'profile.mustChangePassword': false,
    emailVerifiedAt: now,
    membershipClinics: [settingsClinicId],
  });
  await settingsClinic.collection('members').doc(staffUid).create({
    id: randomUUID(),
    userId: staffUid,
    role: 'OWNER',
    status: 'ACTIVE',
    overrides: [],
    doctorId: null,
  });
  await catalogSession.create({
    uid: staffUid,
    userId: staffUid,
    credentialVersion: 0,
    refreshTokenHash: 'a'.repeat(64),
    previousRefreshTokenHash: null,
    previousRotatedAt: null,
    createdAt: now,
    lastUsedAt: now,
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    revokedAt: null,
  });
  const customToken = await getAuth(firebase).createCustomToken(staffUid, {
    appSessionId: catalogSessionId,
  });
  const exchange = await globalThis.fetch(
    'http://127.0.0.1:9299/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=demo-key',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: customToken, returnSecureToken: true }),
      signal: globalThis.AbortSignal.timeout(10000),
    },
  );
  assert.equal(exchange.status, 200);
  const tokenResult = await exchange.json();
  assert.equal(typeof tokenResult.idToken, 'string');
  const headers = {
    Authorization: 'Bearer ' + tokenResult.idToken,
    'X-Clinic-Id': settingsClinicId,
    'Content-Type': 'application/json',
  };
  const call = async (path, method = 'GET', body, status = 200) => {
    const response = await globalThis.fetch(root + path, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: globalThis.AbortSignal.timeout(25000),
    });
    assert.equal(response.status, status, path);
    return response.status === 204 ? null : response.json();
  };
  assert.deepEqual(await call('/api/v1/doctors'), []);
  const analyticsDate = new Date().toISOString().slice(0, 10);
  assert.deepEqual(
    await call('/api/v1/operations/retention/run', 'POST', {}, 201),
    {
      messagePayloadsRedacted: 0,
      webhookPayloadsRedacted: 0,
    },
  );
  for (const kind of ['messages', 'reminders'])
    assert.equal(
      (
        await call(
          '/api/v1/operations/' + kind + '/' + randomUUID() + '/replay',
          'POST',
          {},
          404,
        )
      ).code,
      'OPERATIONAL_FAILURE_NOT_FOUND',
    );
  const dashboard = await call(
    '/api/v1/analytics/dashboard?date=' + analyticsDate,
  );
  assert.equal(dashboard.counts.total, 0);
  assert.deepEqual(dashboard.upcomingAppointments, []);
  const trends = await call(
    '/api/v1/analytics/appointments?from=' +
      analyticsDate +
      '&to=' +
      analyticsDate,
  );
  assert.equal(trends.days.length, 1);
  assert.equal(trends.totals.total, 0);
  const overview = await call('/api/v1/analytics/owner-overview');
  assert.equal(overview.counts.activeDoctors, 0);
  assert.equal(overview.setup.services, false);
  await call('/api/v1/analytics/dashboard?date=invalid', 'GET', undefined, 400);
  log(
    'Native analytics dashboard, owner setup and appointment trend routes use current empty clinic data.',
  );
  const service = await call(
    '/api/v1/services',
    'POST',
    { name: 'Synthetic runtime service', durationMinutes: 20 },
    201,
  );
  const doctor = await call(
    '/api/v1/doctors',
    'POST',
    { name: 'Synthetic runtime doctor', serviceIds: [service.id] },
    201,
  );
  assert.equal(doctor.bookingReady, false);
  assert.deepEqual(await call('/api/v1/patients'), []);
  const patientInput = {
    name: 'Synthetic runtime patient',
    whatsappE164: '+15550001111',
  };
  const patient = await call('/api/v1/patients', 'POST', patientInput, 201);
  const auditSummary = await call(
    '/api/v1/reports/audit?action=PATIENT_CREATED',
  );
  assert.equal(auditSummary.items.length, 1);
  assert.equal(auditSummary.items[0].entityId, patient.id);
  assert.equal(auditSummary.items[0].actorType, 'USER');
  assert.equal(Object.hasOwn(auditSummary.items[0], 'after'), false);
  const auditExport = await call(
    '/api/v1/reports/audit/export?action=PATIENT_CREATED',
  );
  assert.equal(auditExport.items[0].after.name, patientInput.name);
  assert.equal(
    auditExport.items[0].after.whatsappE164,
    patientInput.whatsappE164,
  );
  await call('/api/v1/reports/audit?limit=101', 'GET', undefined, 400);
  log(
    'Native audit summary/export HTTP routes use actual patient history and preserve metadata/change boundaries.',
  );
  const removalPath = '/api/v1/record-deletion/patients/' + patient.id;
  assert.equal(
    (await call(removalPath + '/preview')).relatedRecords.activeAppointments,
    0,
  );
  assert.deepEqual(await call(removalPath + '/archive', 'POST', {}, 201), {
    id: patient.id,
    resource: 'patients',
    operation: 'archive',
  });
  assert.equal(
    (await call('/api/v1/record-deletion/patients?archived=true'))[0].id,
    patient.id,
  );
  await call(removalPath + '/restore', 'POST', {}, 201);
  assert.equal(
    (await call('/api/v1/record-deletion/patients'))[0].id,
    patient.id,
  );
  log(
    'Native removal preview/archive/restore preserves the patient used by subsequent booking and portal journeys.',
  );
  assert.equal(patient.appointmentCount, 0);
  assert.deepEqual(
    (await call('/api/v1/patients/' + patient.id)).upcomingAppointments,
    [],
  );
  const duplicate = await call('/api/v1/patients', 'POST', patientInput, 409);
  assert.equal(duplicate.code, 'PATIENT_ALREADY_EXISTS');
  assert.equal(duplicate.patientId, patient.id);
  assert.equal(
    (await call('/api/v1/patients?search=RUNTIME'))[0].id,
    patient.id,
  );
  await call('/api/v1/clinics/current/opening-hours', 'PUT', {
    openingHours: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      startLocalTime: '09:00',
      endLocalTime: '18:00',
    })),
  });
  const loaded = await call('/api/v1/doctors/' + doctor.id);
  assert.equal(loaded.bookingReady, true);
  const weeklySchedules = Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    startLocalTime: '09:00',
    endLocalTime: '18:00',
  }));
  const schedule = await call(
    '/api/v1/doctors/' + doctor.id + '/schedule',
    'PUT',
    { scheduleMode: 'CUSTOM', weeklySchedules, breaks: [] },
  );
  assert.equal(schedule.weeklySchedules.length, 7);
  const dateFrom = new Date(Date.now() + 172800000).toISOString().slice(0, 10);
  const earliest = await call(
    '/api/v1/availability/earliest?serviceId=' +
      service.id +
      '&dateFrom=' +
      dateFrom,
  );
  assert.equal(earliest.slots.length, 20);
  const date = earliest.slots[0].localDate;
  const availabilityPath =
    '/api/v1/availability?doctorId=' +
    doctor.id +
    '&serviceId=' +
    service.id +
    '&date=' +
    date;
  const free = await call(availabilityPath);
  assert.ok(free.slots.length > 1);
  const occupied = free.slots[0];
  const blocker = await call(
    '/api/v1/appointments',
    'POST',
    {
      doctorId: doctor.id,
      startAt: occupied.startAt,
      patientId: patient.id,
      serviceId: service.id,
    },
    201,
  );
  assert.equal(blocker.status, 'CONFIRMED');
  assert.equal(blocker.events[0].eventType, 'APPOINTMENT_CREATED');
  await reminderRuntimeSmoke(db, settingsClinicId, blocker.id);
  const automaticNotification = db.doc(
    'appointmentNotificationJobs/' + blocker.events[0].id,
  );
  let automaticNotificationState;
  for (let attempt = 0; attempt < 120; attempt++) {
    automaticNotificationState = (await automaticNotification.get()).data();
    if (automaticNotificationState?.status === 'FAILED') break;
    await delay(200);
  }
  assert.equal(
    automaticNotificationState?.status,
    'FAILED',
    'actual automatic notification trigger',
  );
  assert.equal(
    automaticNotificationState.lastError,
    'WHATSAPP_CONNECTION_UNAVAILABLE',
  );
  assert.equal(automaticNotificationState.messageId, null);
  const notificationStatus = await call(
    '/api/v1/appointments/' + blocker.id + '/notification',
  );
  assert.equal(
    notificationStatus.failureCode,
    'WHATSAPP_CONNECTION_UNAVAILABLE',
  );
  const replacement = await call(
    '/api/v1/appointments/' + blocker.id + '/send-new-link',
    'POST',
    {},
    201,
  );
  assert.equal(replacement.status, 'FAILED');
  assert.deepEqual(Object.keys(replacement).sort(), [
    'notificationId',
    'status',
  ]);
  log(
    'Native notification status/resend routes and actual automatic notification trigger passed with live provider disabled.',
  );
  const portalToken = randomBytes(32).toString('base64url');
  const portalHash = createHash('sha256').update(portalToken).digest('hex');
  const portalGrantId = randomUUID(),
    portalAt = new Date().toISOString();
  const portalScope = {
    clinicId: settingsClinicId,
    appointmentId: blocker.id,
    patientId: patient.id,
  };
  const portalBatch = db.batch();
  portalBatch.create(
    settingsClinic.collection('portalGrants').doc(portalGrantId),
    {
      ...portalScope,
      id: portalGrantId,
      tokenHash: portalHash,
      status: 'ACTIVE',
      createdAt: portalAt,
      expiresAt: new Date(
        Date.parse(blocker.endAt) + 7 * 86400000,
      ).toISOString(),
      revokedAt: null,
    },
  );
  portalBatch.create(db.doc('portalTokenClaims/' + portalHash), {
    ...portalScope,
    grantId: portalGrantId,
  });
  portalBatch.create(
    settingsClinic.collection('portalAccess').doc(blocker.id),
    {
      ...portalScope,
      activeGrantId: portalGrantId,
      pendingGrantId: null,
      revision: randomUUID(),
      updatedAt: portalAt,
    },
  );
  await portalBatch.commit();
  const portalHeaders = {
    Origin: 'http://localhost:3000',
    'Content-Type': 'application/json',
  };
  const portalExchange = await globalThis.fetch(
    root + '/api/v1/patient-portal/exchange',
    {
      method: 'POST',
      headers: portalHeaders,
      body: JSON.stringify({ portalToken }),
      signal: globalThis.AbortSignal.timeout(25000),
    },
  );
  assert.equal(portalExchange.status, 200);
  const portalDto = await portalExchange.json();
  assert.equal(
    portalDto.appointment.bookingReference,
    blocker.bookingReference,
  );
  assert.equal(JSON.stringify(portalDto).includes(portalToken), false);
  assert.equal(JSON.stringify(portalDto).includes(patient.id), false);
  const portalSetCookie = portalExchange.headers.get('set-cookie');
  assert.ok(
    portalSetCookie?.includes('HttpOnly') &&
      portalSetCookie.includes('Secure') &&
      portalSetCookie.includes('SameSite=Strict'),
  );
  const portalCookie = portalSetCookie.split(';')[0];
  const portalRead = await globalThis.fetch(
    root + '/api/v1/patient-portal/appointment',
    {
      headers: { ...portalHeaders, Cookie: portalCookie },
      signal: globalThis.AbortSignal.timeout(25000),
    },
  );
  assert.equal(portalRead.status, 200);
  const portalCsrf = await globalThis.fetch(
    root + '/api/v1/patient-portal/csrf',
    {
      headers: { ...portalHeaders, Cookie: portalCookie },
      signal: globalThis.AbortSignal.timeout(25000),
    },
  );
  assert.equal(portalCsrf.status, 200);
  const portalCsrfBody = await portalCsrf.json();
  const verificationHeaders = {
    ...portalHeaders,
    Cookie: portalCookie,
    'X-Portal-Csrf': portalCsrfBody.csrfToken,
  };
  const verificationUnavailable = await globalThis.fetch(
    root + '/api/v1/patient-portal/verification/request',
    {
      method: 'POST',
      headers: verificationHeaders,
      body: '{}',
      signal: globalThis.AbortSignal.timeout(25000),
    },
  );
  assert.equal(verificationUnavailable.status, 503);
  const invalidVerification = await globalThis.fetch(
    root + '/api/v1/patient-portal/verification/verify',
    {
      method: 'POST',
      headers: verificationHeaders,
      body: JSON.stringify({ challengeId: randomUUID(), code: '000000' }),
      signal: globalThis.AbortSignal.timeout(25000),
    },
  );
  assert.equal(invalidVerification.status, 403);
  const portalOptions = await globalThis.fetch(
    root +
      '/api/v1/patient-portal/reschedule/options?localDate=' +
      portalDto.appointment.localDate,
    {
      headers: verificationHeaders,
      signal: globalThis.AbortSignal.timeout(25000),
    },
  );
  assert.equal(portalOptions.status, 200);
  assert.equal((await portalOptions.json()).bookingMode, 'TIME_SLOT');
  for (const kind of ['cancel', 'reschedule'])
    for (const action of ['prepare', 'commit']) {
      const cancellation = await globalThis.fetch(
        root + '/api/v1/patient-portal/actions/' + kind + '/' + action,
        {
          method: 'POST',
          headers: { ...verificationHeaders, 'Idempotency-Key': randomUUID() },
          body: JSON.stringify(
            action === 'prepare'
              ? kind === 'cancel'
                ? {}
                : {
                    target: {
                      bookingMode: 'TIME_SLOT',
                      startAt: blocker.startAt,
                    },
                  }
              : { intentId: randomUUID() },
          ),
          signal: globalThis.AbortSignal.timeout(25000),
        },
      );
      assert.equal(cancellation.status, 403);
    }
  const portalLogout = await globalThis.fetch(
    root + '/api/v1/patient-portal/logout',
    {
      method: 'POST',
      headers: {
        ...portalHeaders,
        Cookie: portalCookie,
        'X-Portal-Csrf': portalCsrfBody.csrfToken,
      },
      body: '{}',
      signal: globalThis.AbortSignal.timeout(25000),
    },
  );
  assert.equal(portalLogout.status, 204);
  const portalExpired = await globalThis.fetch(
    root + '/api/v1/patient-portal/appointment',
    {
      headers: { ...portalHeaders, Cookie: portalCookie },
      signal: globalThis.AbortSignal.timeout(25000),
    },
  );
  assert.equal(portalExpired.status, 401);
  log(
    'Native portal exchange/read/CSRF/logout HTTP journey passed with a secure cookie and redacted appointment.',
  );
  assert.equal(
    (await call('/api/v1/appointments/' + blocker.id)).id,
    blocker.id,
  );
  assert.equal((await call('/api/v1/appointments?limit=1'))[0].id, blocker.id);
  const actualHistory = await call('/api/v1/patients/' + patient.id);
  assert.equal(actualHistory.appointmentCount, 1);
  assert.equal(actualHistory.upcomingAppointments[0].id, blocker.id);
  assert.equal(
    (await call('/api/v1/patients'))[0].nextAppointmentAt,
    occupied.startAt,
  );
  assert.ok(
    !(await call(availabilityPath)).slots.some(
      (slot) => slot.startAt === occupied.startAt,
    ),
  );
  const duplicateBooking = await call(
    '/api/v1/appointments',
    'POST',
    {
      doctorId: doctor.id,
      patientId: patient.id,
      serviceId: service.id,
      startAt: occupied.startAt,
    },
    409,
  );
  assert.equal(duplicateBooking.code, 'SLOT_UNAVAILABLE');
  const moved = await call(
    '/api/v1/appointments/' + blocker.id + '/reschedule',
    'POST',
    { startAt: free.slots[1].startAt },
    201,
  );
  assert.equal(moved.id, blocker.id);
  assert.equal(moved.startAt, free.slots[1].startAt);
  assert.ok(
    (await call(availabilityPath)).slots.some(
      (slot) => slot.startAt === occupied.startAt,
    ),
  );
  const cancelled = await call(
    '/api/v1/appointments/' + blocker.id + '/cancel',
    'POST',
    { reason: 'Synthetic runtime cancellation' },
    201,
  );
  assert.equal(cancelled.status, 'CANCELLED');
  assert.ok(
    (await call(availabilityPath)).slots.some(
      (slot) => slot.startAt === moved.startAt,
    ),
  );
  const policyRows = (
    await settingsClinic
      .collection('reminders')
      .where('appointmentId', '==', blocker.id)
      .get()
  ).docs;
  assert.ok(policyRows.length > 0);
  assert.ok(policyRows.every((doc) => doc.data().status === 'CANCELLED'));
  const doctorBooking = await call(
    '/api/v1/appointments',
    'POST',
    {
      patientId: patient.id,
      doctorId: doctor.id,
      serviceId: service.id,
      startAt: occupied.startAt,
    },
    201,
  );
  // Change only synthetic fixture membership/link atomically. The same bearer
  // must pick up current server authority, including Doctor own-resource binding.
  const ownerToDoctor = db.batch();
  ownerToDoctor.update(settingsClinic.collection('members').doc(staffUid), {
    role: 'DOCTOR',
    doctorId: doctor.id,
  });
  ownerToDoctor.update(settingsClinic.collection('doctors').doc(doctor.id), {
    userId: staffUid,
  });
  ownerToDoctor.update(settingsClinic, { _linkFence: randomUUID() });
  await ownerToDoctor.commit();
  const ownAppointments = await call(
    '/api/v1/doctor/me/appointments?status=CONFIRMED&limit=1',
  );
  assert.equal(ownAppointments.length, 1);
  assert.equal(ownAppointments[0].id, doctorBooking.id);
  const injectedDoctor = await call(
    '/api/v1/doctor/me/appointments?doctorId=' + randomUUID(),
    'GET',
    undefined,
    400,
  );
  assert.equal(injectedDoctor.code, 'INVALID_APPOINTMENT_INPUT');
  await call(
    '/api/v1/appointments/' + doctorBooking.id + '/complete',
    'POST',
    undefined,
    403,
  );
  const completedOwn = await call(
    '/api/v1/doctor/me/appointments/' + doctorBooking.id + '/transition',
    'POST',
    { status: 'COMPLETED' },
    201,
  );
  assert.equal(completedOwn.status, 'COMPLETED');
  const ownReminders = (
    await settingsClinic
      .collection('reminders')
      .where('appointmentId', '==', doctorBooking.id)
      .get()
  ).docs;
  assert.ok(ownReminders.length > 0);
  assert.ok(ownReminders.every((doc) => doc.data().status === 'CANCELLED'));
  assert.equal((await call('/api/v1/doctor/me')).id, doctor.id);
  assert.equal(
    (await call('/api/v1/doctor/me/schedule?doctorId=' + randomUUID()))
      .doctorId,
    doctor.id,
  );
  await call('/api/v1/doctor/me/schedule', 'PUT', {
    weeklySchedules,
    breaks: [],
  });
  const rejectedMode = await call(
    '/api/v1/doctor/me/schedule',
    'PUT',
    { scheduleMode: 'CUSTOM', weeklySchedules, breaks: [] },
    400,
  );
  assert.equal(rejectedMode.code, 'INVALID_SCHEDULE');
  const closed = await call(
    '/api/v1/doctor/me/exceptions',
    'POST',
    { localDate: date, type: 'CLOSED' },
    201,
  );
  assert.ok(
    (await call('/api/v1/doctor/me/schedule')).exceptions.some(
      (row) => row.id === closed.id,
    ),
  );
  await call(
    '/api/v1/doctor/me/exceptions/' + closed.id,
    'DELETE',
    undefined,
    204,
  );
  const doctorToOwner = db.batch();
  doctorToOwner.update(settingsClinic.collection('members').doc(staffUid), {
    role: 'OWNER',
    doctorId: null,
  });
  doctorToOwner.update(settingsClinic.collection('doctors').doc(doctor.id), {
    userId: null,
  });
  doctorToOwner.update(settingsClinic, { _linkFence: randomUUID() });
  await doctorToOwner.commit();
  await call('/api/v1/doctors/' + doctor.id + '/booking-mode', 'PATCH', {
    bookingMode: 'TOKEN_QUEUE',
  });
  const queueSessions = await call(
    '/api/v1/token-queue/sessions?doctorId=' + doctor.id + '&localDate=' + date,
  );
  assert.equal(queueSessions.length, 1);
  const queueSession = queueSessions[0],
    queuePath = '/api/v1/token-queue/sessions/' + queueSession.id;
  const queueAvailability = await call(
    '/api/v1/token-queue/availability?doctorId=' +
      doctor.id +
      '&patientId=' +
      patient.id +
      '&serviceId=' +
      service.id +
      '&localDate=' +
      date,
  );
  assert.equal(queueAvailability.sessions[0].available, true);
  const tokenInput = {
    patientId: patient.id,
    serviceId: service.id,
    queueSessionId: queueSession.id,
  };
  const tokenOne = await call(
    '/api/v1/token-queue/bookings',
    'POST',
    tokenInput,
    201,
  );
  const tokenTwo = await call(
    '/api/v1/token-queue/bookings',
    'POST',
    tokenInput,
    201,
  );
  assert.equal(tokenOne.entry.tokenNumber, 1);
  assert.equal(tokenTwo.entry.tokenNumber, 2);
  assert.equal((await call(queuePath)).waitingCount, 2);
  assert.equal(
    (await call(queuePath + '/call-first', 'POST', undefined, 201)).id,
    tokenOne.entry.id,
  );
  assert.equal(
    (await call(queuePath + '/call-first', 'POST', undefined, 201)).id,
    tokenOne.entry.id,
  );
  const queueOwnLink = db.batch();
  queueOwnLink.update(settingsClinic.collection('members').doc(staffUid), {
    role: 'DOCTOR',
    doctorId: doctor.id,
  });
  queueOwnLink.update(settingsClinic.collection('doctors').doc(doctor.id), {
    userId: staffUid,
  });
  queueOwnLink.update(settingsClinic, { _linkFence: randomUUID() });
  await queueOwnLink.commit();
  const ownQueuePath = '/api/v1/doctor/me/queue/' + queueSession.id;
  assert.equal(
    (await call('/api/v1/doctor/me/queue?localDate=' + date))[0].id,
    queueSession.id,
  );
  assert.equal((await call(ownQueuePath)).current.id, tokenOne.entry.id);
  assert.equal(
    (
      await call(
        ownQueuePath + '/complete-next',
        'POST',
        {
          expectedCurrentEntryId: tokenOne.entry.id,
        },
        201,
      )
    ).current.id,
    tokenTwo.entry.id,
  );
  assert.equal(
    (
      await call(
        ownQueuePath + '/complete-next',
        'POST',
        { expectedCurrentEntryId: tokenOne.entry.id },
        409,
      )
    ).code,
    'TOKEN_QUEUE_CURRENT_CHANGED',
  );
  assert.equal(
    (
      await call(
        ownQueuePath + '/no-show-next',
        'POST',
        {
          expectedCurrentEntryId: tokenTwo.entry.id,
        },
        201,
      )
    ).current,
    null,
  );
  assert.equal(
    (await call(ownQueuePath + '/close', 'POST', undefined, 201)).status,
    'CLOSED',
  );
  assert.equal(
    (await call('/api/v1/doctor/me/queue?localDate=' + date))[0].status,
    'CLOSED',
  );
  const queueOwnerRestore = db.batch();
  queueOwnerRestore.update(settingsClinic.collection('members').doc(staffUid), {
    role: 'OWNER',
    doctorId: null,
  });
  queueOwnerRestore.update(
    settingsClinic.collection('doctors').doc(doctor.id),
    { userId: null },
  );
  queueOwnerRestore.update(settingsClinic, { _linkFence: randomUUID() });
  await queueOwnerRestore.commit();
  assert.equal(
    (await call('/api/v1/token-queue/bookings', 'POST', tokenInput, 409)).code,
    'TOKEN_QUEUE_CLOSED',
  );
  for (const id of [tokenOne.appointmentId, tokenTwo.appointmentId]) {
    const rows = (
      await settingsClinic
        .collection('reminders')
        .where('appointmentId', '==', id)
        .get()
    ).docs;
    assert.ok(rows.length > 0);
    assert.ok(rows.every((doc) => doc.data().status === 'CANCELLED'));
  }
  const connectionPath = '/api/v1/whatsapp/connection';
  assert.equal((await call(connectionPath)).configured, false);
  const savedConnection = await call(
    connectionPath,
    'POST',
    whatsAppInput,
    201,
  );
  assert.equal(savedConnection.ready, false);
  assert.equal(savedConnection.connectionStatus, 'PENDING');
  const storedConnection = (
    await settingsClinic.collection('whatsappConnections').doc('main').get()
  ).data();
  assert.ok(storedConnection.accessTokenCiphertext.startsWith('v1.'));
  assert.equal(storedConnection.tokenKeyVersion, 1);
  assert.ok(
    !JSON.stringify(storedConnection).includes(whatsAppInput.accessToken),
  );
  assert.ok(
    !JSON.stringify(savedConnection).includes(
      storedConnection.accessTokenCiphertext,
    ),
  );
  for (const claim of whatsAppClaims.slice(0, 2)) {
    assert.equal((await claim.get()).data().clinicId, settingsClinicId);
    assert.equal((await claim.get()).data().connectionId, savedConnection.id);
  }
  assert.equal((await call(connectionPath)).id, savedConnection.id);
  assert.equal(
    (await call(connectionPath + '/rotate-credentials', 'POST', {}, 201)).id,
    savedConnection.id,
  );
  assert.equal(
    (await call(connectionPath + '/validate', 'POST', {}, 503)).code,
    'WHATSAPP_PROVIDER_NOT_CONFIGURED',
  );
  assert.equal(
    (
      await call(
        connectionPath + '/access-token',
        'POST',
        { accessToken: 'synthetic-replacement-token' },
        503,
      )
    ).code,
    'WHATSAPP_PROVIDER_NOT_CONFIGURED',
  );
  assert.equal(
    (
      await settingsClinic.collection('whatsappConnections').doc('main').get()
    ).data().revision,
    storedConnection.revision,
  );
  assert.equal(
    (await call(connectionPath, 'POST', { ...whatsAppInput, ready: true }, 400))
      .code,
    'INVALID_WHATSAPP_CONNECTION_INPUT',
  );
  await operationClinic.create({
    id: operationClinic.id,
    status: 'ACTIVE',
    deletedAt: null,
    timezone: 'UTC',
    currency: 'INR',
    entitlementMode: 'LEGACY_FULL_ACCESS',
  });
  await operationClinic.collection('members').doc(staffUid).create({
    id: randomUUID(),
    userId: staffUid,
    role: 'OWNER',
    status: 'ACTIVE',
    overrides: [],
    doctorId: null,
  });
  await staffUser.update({
    membershipClinics: [settingsClinicId, operationClinic.id],
  });
  headers['X-Clinic-Id'] = operationClinic.id;
  const siblingConnection = await call(
    connectionPath,
    'POST',
    siblingWhatsAppInput,
    201,
  );
  headers['X-Clinic-Id'] = settingsClinicId;
  const disconnect = await globalThis.fetch(root + connectionPath, {
    method: 'DELETE',
    headers,
    body: '{}',
    signal: globalThis.AbortSignal.timeout(25000),
  });
  assert.ok([200, 503].includes(disconnect.status));
  const disconnectBody = await disconnect.json();
  if (disconnect.status === 503)
    assert.equal(disconnectBody.code, 'WHATSAPP_OPERATION_PENDING');
  const disconnectDeadline = Date.now() + 25000;
  while (
    (await call(connectionPath)).configured &&
    Date.now() < disconnectDeadline
  )
    await delay(200);
  assert.equal((await call(connectionPath)).configured, false);
  const localOperations = (
    await db
      .collection('whatsappOperations')
      .where('clinicId', '==', settingsClinicId)
      .get()
  ).docs;
  assert.equal(localOperations.length, 1);
  const completedOperation = localOperations[0].data();
  assert.equal(completedOperation.status, 'SUCCEEDED');
  assert.equal(completedOperation.externalRequired, false);
  assert.equal(
    (await call(connectionPath + '/operations/' + localOperations[0].id))
      .status,
    'SUCCEEDED',
  );
  headers['X-Clinic-Id'] = operationClinic.id;
  assert.equal((await call(connectionPath)).configured, true);
  assert.equal(
    (await call(connectionPath, 'DELETE', {}, 503)).code,
    'WHATSAPP_PROVIDER_NOT_CONFIGURED',
  );
  // Exercise the real Firestore-created worker against a durable synthetic
  // intent: missing live transport must fail safely without external dispatch.
  const failedOperation = db.collection('whatsappOperations').doc(randomUUID()),
    operationRevision = randomUUID();
  const workerFixture = db.batch();
  workerFixture.update(
    operationClinic.collection('whatsappConnections').doc('main'),
    { operationId: failedOperation.id, revision: operationRevision },
  );
  workerFixture.update(operationClinic, { _whatsappFence: randomUUID() });
  workerFixture.set(db.doc('whatsappAccountRegistry/main'), {
    revision: randomUUID(),
  });
  workerFixture.set(
    db.doc(
      'whatsappAccounts/' +
        createHash('sha256').update(whatsAppInput.wabaId).digest('hex'),
    ),
    { wabaId: whatsAppInput.wabaId, operationId: failedOperation.id },
  );
  workerFixture.create(failedOperation, {
    ...completedOperation,
    id: failedOperation.id,
    clinicId: operationClinic.id,
    connectionId: siblingConnection.id,
    connectionRevision: operationRevision,
    status: 'PENDING',
    externalRequired: true,
    attempts: 0,
    leaseId: null,
    leaseUntil: null,
    failureCode: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    nextAttemptAt: new Date().toISOString(),
  });
  await workerFixture.commit();
  const workerDeadline = Date.now() + 25000;
  while (
    (await failedOperation.get()).data().status !== 'FAILED' &&
    Date.now() < workerDeadline
  )
    await delay(200);
  assert.equal((await failedOperation.get()).data().status, 'FAILED');
  assert.equal(
    (await failedOperation.get()).data().failureCode,
    'WHATSAPP_PROVIDER_NOT_CONFIGURED',
  );
  assert.equal((await call(connectionPath)).configured, true);
  headers['X-Clinic-Id'] = settingsClinicId;
  const signupBase =
    '/api/v1/platform/clinics/' + operationClinic.id + '/whatsapp';
  assert.equal(
    (await call(signupBase + '/signup-session', 'POST', {}, 403)).code,
    'FORBIDDEN',
  );
  await staffUser.update({ 'profile.platformRole': 'PLATFORM_OWNER' });
  const paymentInput = {
    idempotencyKey: randomUUID(),
    amountMinor: 1000,
    method: 'CASH',
    paidAt: new Date().toISOString(),
    periodFrom: '2026-10-01',
    periodTo: '2026-10-31',
  };
  const paymentPath =
    '/api/v1/platform/clinics/' + settingsClinicId + '/payments';
  const payment = await call(paymentPath, 'POST', paymentInput, 201);
  assert.equal(payment.amountMinor, paymentInput.amountMinor);
  assert.equal(payment.clinic.id, settingsClinicId);
  assert.equal(payment.recordedBy.id, staffUid);
  assert.equal(
    (await call(paymentPath, 'POST', paymentInput, 201)).id,
    payment.id,
  );
  assert.equal(
    (await call('/api/v1/platform/payments/' + payment.id)).id,
    payment.id,
  );
  assert.equal(
    (await call('/api/v1/platform/payments?clinicId=' + settingsClinicId)).items
      .length,
    1,
  );
  assert.equal(
    (
      await call(
        paymentPath,
        'POST',
        { ...paymentInput, amountMinor: 2000 },
        409,
      )
    ).code,
    'PAYMENT_IDEMPOTENCY_CONFLICT',
  );
  log(
    'Native offline payment create/list/detail HTTP routes and idempotent audit ledger passed.',
  );
  assert.deepEqual(await call(signupBase + '/templates'), []);
  assert.deepEqual(await call(signupBase + '/message-options'), []);
  assert.deepEqual(await call('/api/v1/whatsapp/templates/capabilities'), {
    appointmentConfirmationReady: false,
    reminderReady: false,
    staffFollowUpReady: false,
  });
  assert.equal(
    (await call(signupBase + '/message-options/refresh', 'POST', {}, 503)).code,
    'WHATSAPP_PROVIDER_NOT_CONFIGURED',
  );
  const templateJobId = randomUUID(),
    templateAt = new Date().toISOString();
  const templateConnection = (
    await operationClinic.collection('whatsappConnections').doc('main').get()
  ).data();
  const templateJobRef = db.doc('whatsappTemplateSyncJobs/' + templateJobId);
  const templateBatch = db.batch();
  templateBatch.create(
    operationClinic.collection('templateCatalogue').doc('main'),
    {
      clinicId: operationClinic.id,
      providerAppId: process.env.FIREBASE_META_WEBHOOK_APP_ID,
      wabaId: templateConnection.wabaId,
      activeSnapshot: null,
      refreshJobId: templateJobId,
      trusted: false,
      count: 0,
      approvedCount: 0,
      synchronizedAt: null,
    },
  );
  templateBatch.create(templateJobRef, {
    id: templateJobId,
    clinicId: operationClinic.id,
    connectionId: templateConnection.id,
    connectionRevision: templateConnection.revision,
    providerAppId: process.env.FIREBASE_META_WEBHOOK_APP_ID,
    wabaId: templateConnection.wabaId,
    actor: {
      uid: staffUid,
      userId: staffUid,
      sessionId: catalogSessionId,
      issuedAt: Math.floor(Date.now() / 1000),
    },
    status: 'PENDING',
    pages: 0,
    templateCount: 0,
    approvedCount: 0,
    attempts: 0,
    pageAttempts: 0,
    cursor: null,
    seenCursors: [],
    failureCode: null,
    workPending: true,
    nextAttemptAt: templateAt,
    leaseId: null,
    leaseUntil: null,
    createdAt: templateAt,
    updatedAt: templateAt,
  });
  await templateBatch.commit();
  const templateDeadline = Date.now() + 25000;
  while (
    (await templateJobRef.get()).data().workPending &&
    Date.now() < templateDeadline
  )
    await delay(200);
  assert.equal((await templateJobRef.get()).data().status, 'SUPERSEDED');
  assert.equal(
    (
      await operationClinic.collection('templateCatalogue').doc('main').get()
    ).data().refreshJobId,
    null,
  );
  const templateStatus = await call(
    signupBase + '/template-operations/' + templateJobId,
  );
  assert.equal(templateStatus.failureCode, 'WHATSAPP_PROVIDER_NOT_CONFIGURED');
  assert.equal(JSON.stringify(templateStatus).includes('actor'), false);
  log(
    'Native template routes and actual Firestore sync trigger passed with live provider disabled.',
  );
  const setupId = randomUUID(),
    optionId = randomUUID(),
    setupApp = process.env.FIREBASE_META_WEBHOOK_APP_ID;
  assert.equal(
    (
      await call(
        signupBase + '/message-options/' + optionId + '/setup',
        'POST',
        {},
        503,
      )
    ).code,
    'WHATSAPP_PROVIDER_NOT_CONFIGURED',
  );
  const setupKey = (...values) =>
    createHash('sha256').update(JSON.stringify(values)).digest('hex');
  const setupInput = {
    name: 'runtime_configured_template',
    languageCode: 'en_US',
    category: 'UTILITY',
    bodyText: 'Hello {{1}}',
    exampleValues: ['Configured example'],
    purpose: 'APPOINTMENT_REMINDER',
    parameterMappings: ['PATIENT_NAME'],
  };
  const setupRef = db.doc('whatsappTemplateSetupJobs/' + setupId);
  await setupRef.create({
    id: setupId,
    optionId,
    clinicId: operationClinic.id,
    connectionId: templateConnection.id,
    connectionRevision: templateConnection.revision,
    providerAppId: setupApp,
    wabaId: templateConnection.wabaId,
    actor: {
      uid: staffUid,
      userId: staffUid,
      sessionId: catalogSessionId,
      issuedAt: Math.floor(Date.now() / 1000),
    },
    identity: setupKey(
      'META',
      setupApp,
      templateConnection.wabaId,
      setupInput.name,
      setupInput.languageCode,
    ),
    optionKey: setupKey('META', setupApp, templateConnection.wabaId, optionId),
    purposeKey: setupKey(
      'META',
      setupApp,
      templateConnection.wabaId,
      setupInput.purpose,
    ),
    blueprintHash: '0'.repeat(64),
    input: setupInput,
    phase: 'BEFORE',
    syncJobId: null,
    refreshes: 1,
    status: 'CHECKING',
    attempts: 0,
    templateId: null,
    result: null,
    refreshRequired: false,
    failureCode: null,
    workPending: true,
    nextAttemptAt: templateAt,
    leaseId: null,
    leaseUntil: null,
    dispatchStartedAt: null,
    confirmedAt: null,
    providerFact: null,
    reconciliation: null,
    reconciliationConnectionRevision: null,
    createdAt: templateAt,
    updatedAt: templateAt,
  });
  const setupDeadline = Date.now() + 25000;
  while (
    (await setupRef.get()).data().workPending &&
    Date.now() < setupDeadline
  )
    await delay(200);
  assert.equal((await setupRef.get()).data().status, 'SUPERSEDED');
  const setupReview = await call(signupBase + '/template-setups/' + setupId);
  assert.equal(
    setupReview.operation.failureCode,
    'WHATSAPP_PROVIDER_NOT_CONFIGURED',
  );
  assert.equal(JSON.stringify(setupReview).includes('exampleValues'), false);
  assert.equal(JSON.stringify(setupReview).includes('sessionId'), false);
  assert.equal(
    (
      await call(
        signupBase + '/template-setups/' + setupId + '/reconcile',
        'POST',
        { outcome: 'APPLIED' },
        400,
      )
    ).code,
    'INVALID_WHATSAPP_TEMPLATE_SETTINGS',
  );
  log(
    'Native template setup HTTP/review and actual setup trigger passed with live provider disabled.',
  );
  assert.equal(
    (await call(signupBase + '/signup-session', 'POST', {}, 503)).code,
    'EMBEDDED_SIGNUP_NOT_CONFIGURED',
  );
  assert.equal(
    (
      await call(
        signupBase + '/complete-signup',
        'POST',
        {
          state: 'synthetic-runtime-state-' + randomUUID(),
          code: 'synthetic-code-' + randomUUID(),
          wabaId: whatsAppInput.wabaId,
          phoneNumberId: siblingWhatsAppInput.phoneNumberId,
        },
        503,
      )
    ).code,
    'EMBEDDED_SIGNUP_NOT_CONFIGURED',
  );
  const signupFixture = db
      .collection('whatsappSignupSessions')
      .doc(randomUUID()),
    stateHash = createHash('sha256').update(randomUUID()).digest('hex'),
    signupRevision = randomUUID();
  const signupBatch = db.batch(),
    siblingRow = (
      await operationClinic.collection('whatsappConnections').doc('main').get()
    ).data(),
    signupNow = new Date().toISOString();
  signupBatch.update(
    operationClinic.collection('whatsappConnections').doc('main'),
    {
      signupSessionId: signupFixture.id,
      revision: signupRevision,
      credentialsStatus: 'VALIDATED',
      assetsStatus: 'VALIDATED',
      credentialsValidatedAt: signupNow,
      assetsValidatedAt: signupNow,
    },
  );
  signupBatch.update(operationClinic, { _whatsappFence: randomUUID() });
  signupBatch.set(db.doc('whatsappSignupGates/' + operationClinic.id), {
    signupId: signupFixture.id,
  });
  signupBatch.create(db.doc('whatsappSignupStates/' + stateHash), {
    signupId: signupFixture.id,
    clinicId: operationClinic.id,
  });
  signupBatch.create(signupFixture, {
    id: signupFixture.id,
    clinicId: operationClinic.id,
    stateHash,
    configHash: 'a'.repeat(64),
    actor: completedOperation.actor,
    status: 'STAGED',
    failureCode: null,
    connectionId: siblingConnection.id,
    operationId: null,
    expectedConnectionId: siblingConnection.id,
    expectedRevision: siblingRow.revision,
    finishedRevision: null,
    requestHash: 'b'.repeat(64),
    wabaId: whatsAppInput.wabaId,
    phoneNumberId: siblingWhatsAppInput.phoneNumberId,
    credentials: null,
    leaseId: null,
    leaseUntil: null,
    workPending: true,
    nextAttemptAt: signupNow,
    attempts: 0,
    createdAt: signupNow,
    updatedAt: signupNow,
    expiresAt: new Date(Date.now() + 600000).toISOString(),
  });
  await signupBatch.commit();
  const signupDeadline = Date.now() + 25000;
  while (
    (await signupFixture.get()).data().status !== 'FAILED' &&
    Date.now() < signupDeadline
  )
    await delay(200);
  assert.equal((await signupFixture.get()).data().status, 'FAILED');
  assert.equal(
    (await signupFixture.get()).data().failureCode,
    'EMBEDDED_SIGNUP_NOT_CONFIGURED',
  );
  assert.equal(
    (await call(signupBase + '/signup/' + signupFixture.id)).status,
    'FAILED',
  );
  assert.equal(
    (
      await operationClinic.collection('whatsappConnections').doc('main').get()
    ).data().signupSessionId,
    null,
  );
  // A synthetic uncertain intent tests operator settlement without a Meta call.
  // It is not evidence of an actual provider outcome or support investigation.
  const reconcilePassword = 'Synthetic-runtime-reconciliation-password';
  await staffUser.update({
    passwordHash: await new Argon2PasswordHasher().hash(reconcilePassword),
  });
  const purgePatient = await call(
    '/api/v1/patients',
    'POST',
    { name: 'Synthetic runtime removal', whatsappE164: '+14155550194' },
    201,
  );
  await call(
    '/api/v1/record-deletion/patients/' + purgePatient.id + '/archive',
    'POST',
    {},
    201,
  );
  const purgePath =
      '/api/v1/platform/record-deletion/patients/' +
      purgePatient.id +
      '/permanent?clinicId=' +
      settingsClinicId,
    purgeBody = {
      password: reconcilePassword,
      confirmation: 'DELETE PERMANENTLY',
    };
  let purgeResponse = await globalThis.fetch(root + purgePath, {
      method: 'POST',
      headers,
      body: JSON.stringify(purgeBody),
      signal: globalThis.AbortSignal.timeout(60000),
    }),
    purgeResult = await purgeResponse.json();
  if (
    purgeResponse.status === 503 &&
    purgeResult.code === 'DELETION_IN_PROGRESS'
  ) {
    const purgeDeadline = Date.now() + 25000;
    let progress = await call(purgeResult.progressUrl);
    while (
      progress.status !== 'DONE' &&
      progress.status !== 'FAILED' &&
      Date.now() < purgeDeadline
    ) {
      await delay(200);
      progress = await call(purgeResult.progressUrl);
    }
    assert.equal(progress.status, 'DONE');
    purgeResponse = await globalThis.fetch(root + purgePath, {
      method: 'POST',
      headers,
      body: JSON.stringify(purgeBody),
      signal: globalThis.AbortSignal.timeout(25000),
    });
    purgeResult = await purgeResponse.json();
  }
  assert.equal(purgeResponse.status, 201);
  assert.deepEqual(purgeResult, {
    id: purgePatient.id,
    resource: 'patients',
    operation: 'permanent',
  });
  assert.equal(
    (await settingsClinic.collection('patients').doc(purgePatient.id).get())
      .exists,
    false,
  );
  log(
    'Exported Functions permanent removal completes with current password and durable job recovery.',
  );
  const reconcileRef = db.collection('whatsappOperations').doc(randomUUID()),
    reconcileRevision = randomUUID(),
    reconcileLease = randomUUID(),
    settledAt = new Date(Date.now() - 240000).toISOString();
  const reconcileFixture = db.batch();
  reconcileFixture.update(
    operationClinic.collection('whatsappConnections').doc('main'),
    {
      operationId: reconcileRef.id,
      revision: reconcileRevision,
    },
  );
  reconcileFixture.set(
    db.doc(
      'whatsappAccounts/' +
        createHash('sha256').update(whatsAppInput.wabaId).digest('hex'),
    ),
    {
      wabaId: whatsAppInput.wabaId,
      operationId: reconcileRef.id,
    },
  );
  reconcileFixture.set(db.doc('whatsappAccountRegistry/main'), {
    revision: randomUUID(),
  });
  reconcileFixture.create(reconcileRef, {
    ...completedOperation,
    id: reconcileRef.id,
    clinicId: operationClinic.id,
    connectionId: siblingConnection.id,
    connectionRevision: reconcileRevision,
    signupId: null,
    reconciliation: null,
    kind: 'REGISTER',
    status: 'UNCERTAIN',
    externalRequired: true,
    attempts: 1,
    leaseId: reconcileLease,
    leaseUntil: settledAt,
    failureCode: 'WHATSAPP_PROVIDER_OUTCOME_UNKNOWN',
    nextAttemptAt: settledAt,
    createdAt: settledAt,
    updatedAt: settledAt,
  });
  await reconcileFixture.commit();
  const reviewBase = signupBase + '/operations/' + reconcileRef.id;
  assert.equal((await call(reviewBase)).operation.status, 'UNCERTAIN');
  const reconciliationInput = {
    password: reconcilePassword,
    outcome: 'NOT_APPLIED',
    evidenceReference: 'SYNTHETIC-' + randomUUID(),
    requestsSettled: true,
    expectedConnectionRevision: reconcileRevision,
    expectedLeaseId: reconcileLease,
  };
  assert.equal(
    (
      await call(
        reviewBase + '/reconcile',
        'POST',
        { ...reconciliationInput, password: 'wrong' },
        401,
      )
    ).code,
    'PASSWORD_CONFIRMATION_FAILED',
  );
  const resolved = await call(
    reviewBase + '/reconcile',
    'POST',
    reconciliationInput,
  );
  assert.equal(resolved.operation.status, 'FAILED');
  assert.equal(
    resolved.operation.failureCode,
    'WHATSAPP_PROVIDER_CONFIRMED_NOT_APPLIED',
  );
  assert.equal(resolved.reconciliation.outcome, 'NOT_APPLIED');
  const reconciliationAudit = await operationClinic
    .collection('auditLogs')
    .where('action', '==', 'WHATSAPP_OPERATION_RECONCILED')
    .get();
  assert.equal(reconciliationAudit.size, 1);
  assert.equal(reconciliationAudit.docs[0].data().actorType, 'USER');
  assert.equal(reconciliationAudit.docs[0].data().entityId, reconcileRef.id);
  assert.equal(
    (await call(reviewBase + '/reconcile', 'POST', reconciliationInput))
      .operation.status,
    'FAILED',
  );
  assert.equal(
    (
      await operationClinic.collection('whatsappConnections').doc('main').get()
    ).data().operationId,
    null,
  );
  assert.equal(
    (
      await operationClinic.collection('whatsappConnections').doc('main').get()
    ).data().providerReviewRequired,
    true,
  );
  await staffUser.update({ 'profile.platformRole': null });
  assert.equal(
    (await call('/api/v1/platform/payments', 'GET', undefined, 403)).code,
    'FORBIDDEN',
  );
  assert.equal(
    (await call(reviewBase, 'GET', undefined, 403)).code,
    'FORBIDDEN',
  );
  // Receive-only credentials are ephemeral and cannot enable an outbound client.
  const challenge = '00123-runtime-challenge';
  const verifyQuery = new URLSearchParams({
    'hub.mode': 'subscribe',
    'hub.verify_token': process.env.FIREBASE_META_WEBHOOK_VERIFY_TOKEN,
    'hub.challenge': challenge,
  });
  const verification = await globalThis.fetch(
    root + '/webhooks/whatsapp?' + verifyQuery.toString(),
  );
  assert.equal(verification.status, 200);
  assert.equal(await verification.text(), challenge);
  const callbackAudit = await db
    .collection('platformAuditLogs')
    .where('appId', '==', process.env.FIREBASE_META_WEBHOOK_APP_ID)
    .get();
  assert.equal(callbackAudit.size, 1);
  assert.equal(
    callbackAudit.docs[0].data().action,
    'WHATSAPP_PLATFORM_CALLBACK_VERIFIED',
  );
  const callbackDeadline = Date.now() + 25000;
  while (
    (await db.doc('whatsappCallbackJobs/META').get()).data()?.workPending ===
      true &&
    Date.now() < callbackDeadline
  )
    await delay(200);
  assert.equal(
    (await db.doc('whatsappCallbackJobs/META').get()).data()?.workPending,
    false,
  );
  const callbackRow = (
    await operationClinic.collection('whatsappConnections').doc('main').get()
  ).data();
  assert.equal(
    callbackRow.callbackAppId,
    process.env.FIREBASE_META_WEBHOOK_APP_ID,
  );
  assert.equal(callbackRow.providerReviewRequired, true);
  const inboundId = 'wamid.runtime.' + randomUUID();
  const inboundBody = JSON.stringify(
    {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: {
                  phone_number_id: siblingWhatsAppInput.phoneNumberId,
                },
                messages: [
                  {
                    id: inboundId,
                    from: '14155550101',
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: 'text',
                    text: { body: 'synthetic runtime booking enquiry' },
                  },
                ],
              },
            },
          ],
        },
      ],
    },
    null,
    2,
  );
  const webhookHeaders = {
    'content-type': 'application/json',
    'x-hub-signature-256':
      'sha256=' +
      createHmac('sha256', process.env.FIREBASE_META_WEBHOOK_APP_SECRET)
        .update(inboundBody)
        .digest('hex'),
  };
  const secondInboundId = 'wamid.runtime.' + randomUUID(),
    secondInboundBody = inboundBody.replaceAll(inboundId, secondInboundId);
  const [inbound, secondInbound] = await Promise.all([
    globalThis.fetch(root + '/webhooks/whatsapp', {
      method: 'POST',
      headers: webhookHeaders,
      body: inboundBody,
    }),
    globalThis.fetch(root + '/webhooks/whatsapp', {
      method: 'POST',
      headers: {
        ...webhookHeaders,
        'x-hub-signature-256':
          'sha256=' +
          createHmac('sha256', process.env.FIREBASE_META_WEBHOOK_APP_SECRET)
            .update(secondInboundBody)
            .digest('hex'),
      },
      body: secondInboundBody,
    }),
  ]);
  assert.equal(inbound.status, 200);
  assert.equal((await inbound.json()).enqueuedCount, 1);
  assert.equal(secondInbound.status, 200);
  assert.equal((await secondInbound.json()).enqueuedCount, 1);
  const replayInbound = await globalThis.fetch(root + '/webhooks/whatsapp', {
    method: 'POST',
    headers: webhookHeaders,
    body: inboundBody,
  });
  assert.equal(replayInbound.status, 200);
  assert.equal((await replayInbound.json()).duplicateCount, 1);
  const forged = await globalThis.fetch(root + '/webhooks/whatsapp', {
    method: 'POST',
    headers: {
      ...webhookHeaders,
      'x-hub-signature-256': 'sha256=' + '0'.repeat(64),
    },
    body: inboundBody,
  });
  assert.equal(forged.status, 401);
  const inboundEvents = await db
    .collection('whatsappWebhookEvents')
    .where('clinicId', '==', operationClinic.id)
    .get();
  assert.equal(inboundEvents.size, 2);
  const firstInbound = inboundEvents.docs.find(
    (row) => row.data().eventKey === inboundId,
  );
  assert.ok(firstInbound);
  const inboundRecord = firstInbound.ref,
    processorDeadline = Date.now() + 25000;
  for (const row of inboundEvents.docs) {
    while (
      !['PROCESSED', 'FAILED'].includes(
        (await row.ref.get()).data()?.processingStatus,
      ) &&
      Date.now() < processorDeadline
    )
      await delay(200);
    assert.equal((await row.ref.get()).data()?.processingStatus, 'PROCESSED');
  }
  const processedInbound = (await inboundRecord.get()).data();
  assert.equal(processedInbound.processingStatus, 'PROCESSED');
  assert.equal(processedInbound.workPending, false);
  assert.equal(processedInbound.automationDisposition, 'SUPPRESSED');
  assert.equal(
    processedInbound.automationBlockedReason,
    'CONNECTION_NOT_READY',
  );
  const receivedMessage = (
    await operationClinic
      .collection('messages')
      .doc(processedInbound.messageId)
      .get()
  ).data();
  assert.equal(receivedMessage.direction, 'INBOUND');
  assert.equal(receivedMessage.textBody, 'synthetic runtime booking enquiry');
  const receiptRef = db.doc('whatsappReadReceiptJobs/' + processedInbound.id);
  const receiptDeadline = Date.now() + 25000;
  while (
    !(await receiptRef.get()).data()?.failureCode &&
    Date.now() < receiptDeadline
  )
    await delay(200);
  assert.equal(
    (await receiptRef.get()).data()?.failureCode,
    'WHATSAPP_PROVIDER_UNAVAILABLE',
  );
  assert.equal((await receiptRef.get()).data()?.workPending, true);
  assert.equal(
    (
      await operationClinic
        .collection('messages')
        .doc(processedInbound.messageId)
        .get()
    ).data()?.status,
    'RECEIVED',
  );
  log(
    'Actual read acknowledgement trigger records disabled transport independently of inbound persistence.',
  );
  const receivedConversation = (
    await operationClinic
      .collection('conversations')
      .doc(processedInbound.conversationId)
      .get()
  ).data();
  assert.equal(receivedConversation.unreadCount, 2);
  assert.equal(receivedConversation.botState, 'IDLE');
  // A server-side fixture cannot turn a suppressed webhook into an authorized
  // automation source. The actual registered consumer records the blocker.
  const suppressedAutomation = db.doc(
    'whatsappAutomationJobs/' + processedInbound.id,
  );
  await suppressedAutomation.create({
    id: processedInbound.id,
    clinicId: operationClinic.id,
    connectionId: processedInbound.connectionId,
    conversationId: processedInbound.conversationId,
    messageId: processedInbound.messageId,
    observedConversationRevision: receivedConversation.revision,
    automationEpoch: receivedConversation.automationEpoch,
    status: 'PENDING',
    workPending: true,
    nextAttemptAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  const workflowDeadline = Date.now() + 25000;
  while (
    ((await suppressedAutomation.get()).data()?.processingAttempts ?? 0) < 1 &&
    Date.now() < workflowDeadline
  )
    await delay(200);
  assert.equal(
    (await suppressedAutomation.get()).data()?.failureCode,
    'AUTOMATION_SOURCE_INCONSISTENT',
  );
  assert.equal(
    (await suppressedAutomation.get()).data()?.responseMessageId ?? null,
    null,
  );
  await suppressedAutomation.delete();
  log(
    'Actual workflow consumer rejects requeued suppressed webhook authority without a reply.',
  );
  headers['X-Clinic-Id'] = operationClinic.id;
  const conversationPath =
    '/api/v1/conversations/' + processedInbound.conversationId;
  const blockedTestSend = await call(
    '/api/v1/whatsapp/connection/test',
    'POST',
    {
      conversationId: processedInbound.conversationId,
      templateId: randomUUID(),
    },
    503,
  );
  assert.equal(blockedTestSend.code, 'WHATSAPP_PROVIDER_UNAVAILABLE');
  assert.equal(
    (
      await operationClinic
        .collection('conversations')
        .doc(processedInbound.conversationId)
        .get()
    ).data()?.mode,
    'BOT',
  );
  log(
    'Native connection test-send route checks disabled transport without changing BOT mode.',
  );
  const handoff = await call(conversationPath + '/handoff', 'POST', {}, 201);
  assert.deepEqual(await call(conversationPath + '/templates'), []);
  assert.equal(
    (
      await call(
        conversationPath + '/template-messages',
        'POST',
        {
          templateId: randomUUID(),
          templateName: 'untrusted_client_name',
        },
        400,
      )
    ).code,
    'INVALID_CONVERSATION_INPUT',
  );
  assert.equal(
    (
      await call(
        conversationPath + '/template-messages',
        'POST',
        {
          templateId: randomUUID(),
        },
        503,
      )
    ).code,
    'WHATSAPP_PROVIDER_UNAVAILABLE',
  );
  assert.equal(handoff.mode, 'HUMAN');
  assert.equal(handoff.botState, 'HANDOFF');
  const takeoverRecord = (
    await operationClinic
      .collection('conversations')
      .doc(processedInbound.conversationId)
      .get()
  ).data();
  assert.ok(takeoverRecord.automationEpoch);
  assert.equal(
    (
      await call(
        conversationPath + '/messages',
        'POST',
        { text: 'synthetic runtime reply' },
        503,
      )
    ).code,
    'WHATSAPP_PROVIDER_UNAVAILABLE',
  );
  const resumed = await call(conversationPath + '/resume-bot', 'POST', {}, 201);
  assert.equal(resumed.mode, 'BOT');
  assert.equal(resumed.takenOverByUserId, null);
  assert.equal(
    (
      await operationClinic
        .collection('conversations')
        .doc(processedInbound.conversationId)
        .get()
    ).data().unreadCount,
    2,
  );
  await call(conversationPath + '/handoff', 'POST', {}, 201);
  const outboundId = randomUUID(),
    outboundAt = new Date().toISOString();
  const outboundRef = db.doc('whatsappOutboundJobs/' + outboundId);
  const outboundBatch = db.batch();
  outboundBatch.create(operationClinic.collection('messages').doc(outboundId), {
    ...receivedMessage,
    id: outboundId,
    direction: 'OUTBOUND',
    senderType: 'USER',
    status: 'QUEUED',
    outboundJobId: outboundId,
    providerMessageId: null,
    sentByUserId: staffUid,
    textBody: 'synthetic disabled transport trigger',
  });
  outboundBatch.create(outboundRef, {
    id: outboundId,
    clinicId: operationClinic.id,
    conversationId: processedInbound.conversationId,
    connectionId: receivedMessage.connectionId,
    connectionRevision: randomUUID(),
    providerAppId: receivedMessage.providerAppId,
    phoneNumberId: receivedMessage.phoneNumberId,
    peerE164: receivedMessage.peerE164,
    automationEpoch: takeoverRecord.automationEpoch,
    actor: {
      uid: staffUid,
      userId: staffUid,
      sessionId: catalogSessionId,
      issuedAt: Math.floor(Date.now() / 1000),
    },
    status: 'PENDING',
    attempts: 0,
    failureCode: null,
    reviewRequired: false,
    workPending: true,
    nextAttemptAt: outboundAt,
    leaseId: null,
    leaseUntil: null,
    providerMessageId: null,
    confirmedAt: null,
    createdAt: outboundAt,
    updatedAt: outboundAt,
  });
  await outboundBatch.commit();
  const outboundDeadline = Date.now() + 25000;
  while (
    (await outboundRef.get()).data()?.status === 'PENDING' &&
    Date.now() < outboundDeadline
  )
    await delay(200);
  assert.equal((await outboundRef.get()).data()?.status, 'FAILED');
  assert.equal(
    (await outboundRef.get()).data()?.failureCode,
    'WHATSAPP_PROVIDER_UNAVAILABLE',
  );
  assert.equal(
    (await call('/api/v1/whatsapp/outbound-messages/' + outboundId)).status,
    'FAILED',
  );
  const templateOutboundId = randomUUID();
  const templateOutboundRef = db.doc(
    'whatsappOutboundJobs/' + templateOutboundId,
  );
  const templateOutboundBatch = db.batch();
  templateOutboundBatch.create(
    operationClinic.collection('messages').doc(templateOutboundId),
    {
      ...(
        await operationClinic.collection('messages').doc(outboundId).get()
      ).data(),
      id: templateOutboundId,
      outboundJobId: templateOutboundId,
      sentByUserId: staffUid,
      messageType: 'TEMPLATE',
      textBody: null,
      status: 'QUEUED',
      outboundSendState: 'NOT_STARTED',
      failureCode: null,
      structuredPayload: {
        type: 'TEMPLATE',
        templateName: 'synthetic_disabled_template',
        languageCode: 'en_US',
      },
    },
  );
  templateOutboundBatch.create(templateOutboundRef, {
    ...(await outboundRef.get()).data(),
    id: templateOutboundId,
    status: 'PENDING',
    workPending: true,
    failureCode: null,
    content: {
      type: 'TEMPLATE',
      templateId: randomUUID(),
      bindingHash: 'a'.repeat(64),
      blueprintHash: 'b'.repeat(64),
      identity: 'c'.repeat(64),
      wabaId: templateConnection.wabaId,
      templateName: 'synthetic_disabled_template',
      languageCode: 'en_US',
    },
    actor: {
      uid: staffUid,
      userId: staffUid,
      sessionId: catalogSessionId,
      issuedAt: Math.floor(Date.now() / 1000),
    },
  });
  await templateOutboundBatch.commit();
  const templateOutboundDeadline = Date.now() + 25000;
  while (
    (await templateOutboundRef.get()).data()?.status === 'PENDING' &&
    Date.now() < templateOutboundDeadline
  )
    await delay(200);
  assert.equal(
    (await templateOutboundRef.get()).data()?.failureCode,
    'WHATSAPP_PROVIDER_UNAVAILABLE',
  );
  assert.equal(
    (await call('/api/v1/whatsapp/outbound-messages/' + templateOutboundId))
      .status,
    'FAILED',
  );
  log(
    'Native staff template HTTP routes and actual disabled-template outbound trigger passed.',
  );
  const botId = randomUUID(),
    botRef = db.doc('whatsappOutboundJobs/' + botId);
  const botContent = sessionMessageContentSchema.parse({
    type: 'INTERACTIVE',
    body: 'Synthetic disabled bot reply',
    action: { type: 'BUTTONS', buttons: [{ id: 'menu:root', title: 'Menu' }] },
  });
  const botBatch = db.batch();
  botBatch.create(operationClinic.collection('messages').doc(botId), {
    ...(
      await operationClinic.collection('messages').doc(outboundId).get()
    ).data(),
    id: botId,
    outboundJobId: botId,
    senderType: 'BOT',
    sentByUserId: null,
    messageType: 'INTERACTIVE',
    textBody: botContent.body,
    structuredPayload: botContent,
    status: 'QUEUED',
    outboundSendState: 'NOT_STARTED',
    failureCode: null,
  });
  botBatch.create(botRef, {
    ...(await outboundRef.get()).data(),
    id: botId,
    actor: null,
    origin: {
      type: 'AUTOMATION',
      jobId: 'd'.repeat(64),
      contentHash: setupKey(JSON.stringify(botContent)),
    },
    content: { type: 'INTERACTIVE' },
    status: 'PENDING',
    workPending: true,
    failureCode: null,
  });
  await botBatch.commit();
  const botDeadline = Date.now() + 25000;
  while (
    (await botRef.get()).data()?.status === 'PENDING' &&
    Date.now() < botDeadline
  )
    await delay(200);
  assert.equal(
    (await botRef.get()).data()?.failureCode,
    'WHATSAPP_PROVIDER_UNAVAILABLE',
  );
  assert.equal(
    (await call('/api/v1/whatsapp/outbound-messages/' + botId)).status,
    'FAILED',
  );
  log(
    'Native BOT origin with no staff actor and actual disabled-interactive outbound trigger passed.',
  );
  // Local fixture: a request whose remote outcome was unknown before number replacement.
  const uncertainFixture = db.batch();
  uncertainFixture.update(outboundRef, {
    status: 'UNCERTAIN',
    attempts: 1,
    workPending: false,
    reviewRequired: true,
    failureCode: 'OUTBOUND_RESULT_UNKNOWN',
  });
  uncertainFixture.update(
    operationClinic.collection('messages').doc(outboundId),
    {
      status: 'QUEUED',
      failureCode: 'OUTBOUND_RESULT_UNKNOWN',
      outboundSendState: 'UNCERTAIN',
      outboundSendAttempts: 1,
      outboundSendStartedAt: outboundAt,
    },
  );
  await uncertainFixture.commit();
  const replacementInput = {
    ...siblingWhatsAppInput,
    phoneNumberId: BigInt('0x' + randomBytes(10).toString('hex')).toString(),
    verifyToken: 'synthetic-replacement-' + randomUUID(),
  };
  for (const [kind, value] of [
    ['Phone', replacementInput.phoneNumberId],
    ['Verify', replacementInput.verifyToken],
  ])
    whatsAppClaims.push(
      db.doc(
        `whatsapp${kind}Claims/` +
          createHash('sha256').update(value).digest('hex'),
      ),
    );
  await call(connectionPath, 'POST', replacementInput, 201);
  const replacementState = (
    await operationClinic.collection('whatsappConnections').doc('main').get()
  ).data();
  const historicalProviderId = 'wamid.historical.' + randomUUID();
  const historicalBody = (status, correlation) =>
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: receivedMessage.phoneNumberId },
                statuses: [
                  {
                    id: historicalProviderId,
                    recipient_id: receivedMessage.peerE164.slice(1),
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    status,
                    ...(correlation
                      ? { biz_opaque_callback_data: outboundId }
                      : {}),
                  },
                ],
              },
            },
          ],
        },
      ],
    });
  const postHistorical = async (body) => {
    const response = await globalThis.fetch(root + '/webhooks/whatsapp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256':
          'sha256=' +
          createHmac('sha256', process.env.FIREBASE_META_WEBHOOK_APP_SECRET)
            .update(body)
            .digest('hex'),
      },
      body,
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const historicalReadBody = historicalBody('read', true);
  assert.equal((await postHistorical(historicalReadBody)).enqueuedCount, 1);
  const historicalDeadline = Date.now() + 25000;
  const historicalMessage = operationClinic
    .collection('messages')
    .doc(outboundId);
  while (
    (await historicalMessage.get()).data()?.status !== 'READ' &&
    Date.now() < historicalDeadline
  )
    await delay(200);
  assert.equal((await historicalMessage.get()).data()?.status, 'READ');
  assert.equal((await outboundRef.get()).data()?.status, 'SUCCEEDED');
  assert.equal(
    (
      await operationClinic.collection('whatsappConnections').doc('main').get()
    ).data().lastWebhookAt,
    replacementState.lastWebhookAt,
  );
  assert.equal((await postHistorical(historicalReadBody)).duplicateCount, 1);
  assert.equal(
    (await postHistorical(historicalBody('sent', false))).enqueuedCount,
    1,
  );
  const historicalSent = (
    await db
      .collection('whatsappWebhookEvents')
      .where('clinicId', '==', operationClinic.id)
      .get()
  ).docs.find((doc) =>
    doc.data().eventKey.startsWith(historicalProviderId + ':SENT:'),
  );
  assert.ok(historicalSent);
  const sentDeadline = Date.now() + 25000;
  while (
    (await historicalSent.ref.get()).data()?.processingStatus !== 'PROCESSED' &&
    Date.now() < sentDeadline
  )
    await delay(200);
  assert.equal(
    (await historicalSent.ref.get()).data()?.processingStatus,
    'PROCESSED',
  );
  assert.equal((await historicalMessage.get()).data()?.status, 'READ');
  const historicalRoutes = await db
    .collection('whatsappDeliveryRoutes')
    .where('messageId', '==', outboundId)
    .get();
  assert.equal(historicalRoutes.size, 1);
  assert.equal(historicalRoutes.docs[0].data().clinicId, operationClinic.id);
  // A provider-only callback can beat the send response after phone transfer.
  headers['X-Clinic-Id'] = settingsClinicId;
  const transferInput = {
    ...whatsAppInput,
    phoneNumberId: receivedMessage.phoneNumberId,
    verifyToken: 'synthetic-transfer-' + randomUUID(),
  };
  whatsAppClaims.push(
    db.doc(
      'whatsappVerifyClaims/' +
        createHash('sha256').update(transferInput.verifyToken).digest('hex'),
    ),
  );
  await call(connectionPath, 'POST', transferInput, 201);
  headers['X-Clinic-Id'] = operationClinic.id;
  const earlyId = randomUUID(),
    earlyProviderId = 'wamid.early.' + randomUUID(),
    earlyNow = new Date().toISOString();
  const earlyJobRef = db.doc('whatsappOutboundJobs/' + earlyId),
    earlyMessageRef = operationClinic.collection('messages').doc(earlyId);
  const earlyJob = {
    ...(await outboundRef.get()).data(),
    id: earlyId,
    actor: {
      uid: staffUid,
      userId: staffUid,
      sessionId: catalogSessionId,
      issuedAt: Math.floor(Date.now() / 1000),
    },
    status: 'DISPATCHING',
    providerMessageId: null,
    confirmedAt: null,
    workPending: true,
    leaseId: randomUUID(),
    leaseUntil: new Date(Date.now() + 120000).toISOString(),
    nextAttemptAt: new Date(Date.now() + 120000).toISOString(),
  };
  const earlyBatch = db.batch();
  earlyBatch.create(earlyJobRef, earlyJob);
  earlyBatch.create(earlyMessageRef, {
    ...(await historicalMessage.get()).data(),
    id: earlyId,
    outboundJobId: earlyId,
    sentByUserId: staffUid,
    providerMessageId: null,
    status: 'QUEUED',
    outboundSendState: 'SENDING',
    failureCode: null,
  });
  await earlyBatch.commit();
  const earlyBody = historicalBody('read', false).replaceAll(
    historicalProviderId,
    earlyProviderId,
  );
  assert.equal((await postHistorical(earlyBody)).enqueuedCount, 1);
  const earlyReceipt = (
    await db
      .collection('whatsappWebhookEvents')
      .where('clinicId', '==', settingsClinicId)
      .get()
  ).docs.find((doc) =>
    doc.data().eventKey.startsWith(earlyProviderId + ':READ:'),
  );
  assert.ok(earlyReceipt);
  const unresolvedDeadline = Date.now() + 25000;
  while (
    (await earlyReceipt.ref.get()).data()?.failureCode !==
      'OUTBOUND_MESSAGE_NOT_FOUND' &&
    Date.now() < unresolvedDeadline
  )
    await delay(200);
  const provisional = (await earlyReceipt.ref.get()).data();
  assert.equal(provisional.routingVerified, false);
  assert.equal(provisional.failureCode, 'OUTBOUND_MESSAGE_NOT_FOUND');
  const earlyRouteKey = createHash('sha256')
    .update(
      JSON.stringify([
        'META',
        earlyJob.providerAppId,
        earlyJob.phoneNumberId,
        earlyProviderId,
      ]),
    )
    .digest('hex');
  const proofBatch = db.batch();
  proofBatch.update(earlyJobRef, {
    status: 'CONFIRMED',
    providerMessageId: earlyProviderId,
    confirmedAt: earlyNow,
    workPending: true,
    nextAttemptAt: earlyNow,
    failureCode: null,
  });
  proofBatch.create(db.doc('whatsappDeliveryRoutes/' + earlyRouteKey), {
    clinicId: operationClinic.id,
    messageId: earlyId,
    conversationId: earlyJob.conversationId,
    connectionId: earlyJob.connectionId,
    connectionRevision: earlyJob.connectionRevision,
    providerAppId: earlyJob.providerAppId,
    phoneNumberId: earlyJob.phoneNumberId,
    peerE164: earlyJob.peerE164,
    providerMessageId: earlyProviderId,
    conflicted: false,
    recoveryPending: true,
    recoveryRevision: randomUUID(),
    recoveryLeaseId: null,
    recoveryLeaseUntil: null,
    nextRecoveryAt: earlyNow,
  });
  await proofBatch.commit();
  const ownerDeadline = Date.now() + 25000;
  while (
    (await earlyMessageRef.get()).data()?.status !== 'READ' &&
    Date.now() < ownerDeadline
  )
    await delay(200);
  assert.equal((await earlyMessageRef.get()).data()?.status, 'READ');
  const resolvedReceipt = (await earlyReceipt.ref.get()).data();
  assert.equal(resolvedReceipt.clinicId, operationClinic.id);
  assert.equal(resolvedReceipt.routingVerified, true);
  assert.equal(resolvedReceipt.payloadHash, provisional.payloadHash);
  assert.ok(resolvedReceipt.attempts >= 2);
  assert.equal(
    (
      await settingsClinic
        .collection('messages')
        .where('providerMessageId', '==', earlyProviderId)
        .get()
    ).size,
    0,
  );
  assert.equal(
    (
      await operationClinic
        .collection('auditLogs')
        .where('action', '==', 'WHATSAPP_DELIVERY_OWNER_RESOLVED')
        .get()
    ).size,
    1,
  );
  const processingPath = '/api/v1/whatsapp/webhook-events/' + inboundRecord.id;
  assert.equal((await call(processingPath)).processingStatus, 'PROCESSED');
  const existingInboundCount = (
    await operationClinic
      .collection('messages')
      .where('direction', '==', 'INBOUND')
      .get()
  ).size;
  // The number was replaced after the original projection; recovery must suppress stale authority.
  await inboundRecord.update({
    processingStatus: 'FAILED',
    workPending: false,
    terminalFailure: true,
    failureCode: 'SYNTHETIC_OPERATOR_RECOVERY',
    leaseId: null,
    leaseUntil: null,
  });
  const failureDirectory = await call('/api/v1/operations/failures');
  const recoveryFailure = failureDirectory.webhooks.find(
    (row) => row.code === 'SYNTHETIC_OPERATOR_RECOVERY',
  );
  assert.ok(recoveryFailure);
  const replayPath =
    '/api/v1/operations/webhooks/' + recoveryFailure.id + '/replay';
  assert.deepEqual(await call(replayPath, 'POST', {}, 201), {
    id: recoveryFailure.id,
    status: 'QUEUED',
  });
  const replayDeadline = Date.now() + 25000;
  while (
    (await inboundRecord.get()).data().processingStatus !== 'SUPPRESSED' &&
    Date.now() < replayDeadline
  )
    await delay(200);
  assert.equal(
    (await inboundRecord.get()).data().processingStatus,
    'SUPPRESSED',
  );
  assert.equal(
    (await inboundRecord.get()).data().suppressionReason,
    'CONNECTION_CHANGED',
  );
  assert.equal(
    (
      await operationClinic
        .collection('messages')
        .where('direction', '==', 'INBOUND')
        .get()
    ).size,
    existingInboundCount,
  );
  assert.equal(
    (await call(replayPath, 'POST', {}, 409)).code,
    'OPERATIONAL_FAILURE_NOT_REPLAYABLE',
  );
  log(
    'Native operational directory and UUID replay use the exported trigger, suppress stale connection authority and preserve inbound message counts.',
  );
  assert.equal(
    (await call(processingPath + '/retry', 'POST', {}, 409)).code,
    'WEBHOOK_RETRY_NOT_AVAILABLE',
  );
  headers['X-Clinic-Id'] = settingsClinicId;
  assert.equal(
    (await call(processingPath, 'GET', undefined, 404)).code,
    'WEBHOOK_EVENT_NOT_FOUND',
  );
  assert.equal(processedInbound.payloadJson.providerEventId, inboundId);
  const unassigned = await call(
    '/api/v1/services/' + service.id + '/doctors',
    'PUT',
    { doctors: [] },
  );
  assert.deepEqual(unassigned.doctors, []);
  assert.deepEqual((await call('/api/v1/doctors/' + doctor.id)).services, []);
  headers['X-Clinic-Id'] = operationClinic.id;
  await inboxRuntimeSmoke(
    root,
    headers,
    call,
    processedInbound.conversationId,
    staffUid,
  );
} finally {
  for (const collection of [
    'whatsappAutomationJobs',
    'whatsappAutomationReplies',
    'whatsappReadReceiptJobs',
    'whatsappTemplateSyncJobs',
    'whatsappTemplateSetupJobs',
    'whatsappTemplateMutationClaims',
    'whatsappOutboundJobs',
    'whatsappDeliveryRoutes',
    'whatsappDeliveryEvents',
    'whatsappProcessingLanes',
  ])
    for (const row of (
      await db
        .collection(collection)
        .where('clinicId', 'in', [settingsClinicId, operationClinic.id])
        .get()
    ).docs)
      await row.ref.delete();
  for (const audit of (
    await db
      .collection('platformAuditLogs')
      .where('appId', '==', process.env.FIREBASE_META_WEBHOOK_APP_ID)
      .get()
  ).docs)
    await audit.ref.delete();
  await db.doc('whatsappPlatformState/META').delete();
  await db.doc('whatsappCallbackJobs/META').delete();
  for (const event of (
    await db
      .collection('whatsappWebhookEvents')
      .where('clinicId', 'in', [settingsClinicId, operationClinic.id])
      .get()
  ).docs)
    await event.ref.delete();
  for (const signup of (
    await db
      .collection('whatsappSignupSessions')
      .where('clinicId', 'in', [settingsClinicId, operationClinic.id])
      .get()
  ).docs) {
    await db.doc('whatsappSignupStates/' + signup.data().stateHash).delete();
    await signup.ref.delete();
  }
  await db.doc('whatsappSignupGates/' + settingsClinicId).delete();
  await db.doc('whatsappSignupGates/' + operationClinic.id).delete();
  for (const operation of (
    await db
      .collection('whatsappOperations')
      .where('clinicId', 'in', [settingsClinicId, operationClinic.id])
      .get()
  ).docs)
    await operation.ref.delete();
  await db
    .doc(
      'whatsappAccounts/' +
        createHash('sha256').update(whatsAppInput.wabaId).digest('hex'),
    )
    .delete();
  const cleanup = db.batch();
  for (const ref of [
    bot,
    manual,
    confirmation,
    reminder,
    job,
    staffJob,
    staffMember,
    staffUser,
    catalogSession,
    clinic,
    ...whatsAppClaims,
  ])
    cleanup.delete(ref);
  await cleanup.commit();
  for (const collection of [
    'payments',
    'platformAuditLogs',
    'recordPurgeJobs',
    'recordPurgeClaims',
    'whatsappPurgedMessages',
  ])
    for (const row of (
      await db
        .collection(collection)
        .where('clinicId', '==', settingsClinicId)
        .get()
    ).docs)
      await row.ref.delete();
  await db.recursiveDelete(settingsClinic);
  for (const collection of ['portalTokenClaims', 'portalSessions'])
    for (const record of (
      await db
        .collection(collection)
        .where('clinicId', '==', settingsClinicId)
        .get()
    ).docs)
      await record.ref.delete();
  await db.recursiveDelete(operationClinic);
  await policyJob.delete();
  await deleteSyntheticIdentity(staffUid);
  await db.terminate();
  await deleteApp(firebase);
}
log(
  'Functions runtime early provisional-delivery ownership recovery, historical delivery after number replacement, takeover/resume, disabled outbound trigger/status and prior journeys passed.',
);
