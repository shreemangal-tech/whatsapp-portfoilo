import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authResponseSchema, type AuthenticatedUser } from '@clinic/contracts';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { RecordDeletionService } from '../src/record-deletion/record-deletion.service.js';
import { OutboundMessageService } from '../src/whatsapp/outbound/outbound-message.service.js';
import { WebhookEventProcessor } from '../src/whatsapp/processing/webhook-event-processor.service.js';
import { DateTime } from 'luxon';

process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('record deletion, password verification and tenant boundaries', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let deletion: RecordDeletionService;
  let clinicId: string;
  let otherClinicId: string;
  let owner: AuthenticatedUser;
  let ownerToken: string;
  let clinicToken: string;
  let readerToken: string;
  const suffix = randomUUID();
  const password = 'delete-test-current-password';
  const userIds: string[] = [];
  const extraClinics: string[] = [];
  const plans: string[] = [];
  const confirm = { password, confirmation: 'DELETE PERMANENTLY' };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureApplication(app);
    await app.init();
    db = app.get(DatabaseService);
    deletion = app.get(RecordDeletionService);
    const hash = await new PasswordHasher().hash(password);
    clinicId = (await createClinic('first')).id;
    otherClinicId = (await createClinic('second')).id;
    for (const [role, platformRole] of [
      ['OWNER', 'PLATFORM_OWNER'],
      ['OWNER', null],
      ['DOCTOR', null],
    ] as const) {
      const user = await db.client.user.create({
        data: {
          email: `${String(userIds.length)}-${suffix}@example.test`,
          name: role,
          passwordHash: hash,
          emailVerifiedAt: new Date(),
          platformRole,
          memberships: { create: { clinicId, role } },
        },
      });
      userIds.push(user.id);
      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ identifier: user.email, password })
        .expect(200);
      const auth = authResponseSchema.parse(response.body);
      if (platformRole) {
        owner = auth.user;
        ownerToken = auth.accessToken;
      } else if (role === 'OWNER') clinicToken = auth.accessToken;
      else readerToken = auth.accessToken;
    }
  });

  afterAll(async () => {
    const ids = [clinicId, otherClinicId, ...extraClinics].filter(Boolean);
    await db.client.payment.deleteMany({ where: { clinicId: { in: ids } } });
    await db.client.clinicSubscription.deleteMany({
      where: { clinicId: { in: ids } },
    });
    await db.client.appointment.deleteMany({
      where: { clinicId: { in: ids } },
    });
    await db.client.doctor.deleteMany({ where: { clinicId: { in: ids } } });
    await db.client.auditLog.deleteMany({
      where: {
        OR: [{ clinicId: { in: ids } }, { deletedClinicId: { in: ids } }],
      },
    });
    await db.client.clinic.deleteMany({ where: { id: { in: ids } } });
    await db.client.plan.deleteMany({ where: { id: { in: plans } } });
    await db.client.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  function createClinic(name: string) {
    return db.client.clinic.create({
      data: {
        name,
        slug: `${name}-${suffix}-${randomUUID()}`,
        currency: 'INR',
        timezone: 'Asia/Kolkata',
        entitlementMode: 'LEGACY_FULL_ACCESS',
      },
    });
  }
  function readerId(): string {
    const id = userIds[2];
    if (id === undefined) throw new Error('Missing reader fixture');
    return id;
  }
  function patient(selectedClinic = clinicId) {
    return db.client.patient.create({
      data: {
        clinicId: selectedClinic,
        name: 'Deletion test patient',
        whatsappE164: `+91${String(Date.now())}${String(Math.floor(Math.random() * 1000))}`,
      },
    });
  }
  function api(
    method: 'get' | 'post',
    path: string,
    token = clinicToken,
    selectedClinic = clinicId,
  ) {
    return request(app.getHttpServer())
      [method](`/api/v1/${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Clinic-Id', selectedClinic);
  }
  function platformPath(kind: string, id: string, operation: string) {
    return `platform/record-deletion/${kind}/${id}/${operation}?clinicId=${clinicId}`;
  }

  it('requires a write permission and never follows a supplied foreign clinic ID', async () => {
    const foreign = await patient(otherClinicId);
    await api(
      'get',
      `record-deletion/patients/${foreign.id}/preview?clinicId=${otherClinicId}`,
    ).expect(404);
    await api('post', `record-deletion/patients/${foreign.id}/archive`).expect(
      404,
    );
    await api('get', 'record-deletion/patients', readerToken).expect(403);
    await api(
      'get',
      'platform/record-deletion/patients?clinicId=' + clinicId,
    ).expect(403);
    await api('get', 'platform/record-deletion/patients', ownerToken).expect(
      400,
    );
    await api('get', 'record-deletion/clinics').expect(403);
    expect(
      (await db.client.patient.findUniqueOrThrow({ where: { id: foreign.id } }))
        .deletedAt,
    ).toBeNull();
  });

  it('removes a patient from the directory with a reversible flag and restores it', async () => {
    const p = await patient();
    await api('post', `record-deletion/patients/${p.id}/archive`).expect(201);
    expect(
      (await db.client.patient.findUniqueOrThrow({ where: { id: p.id } }))
        .deletedAt,
    ).not.toBeNull();
    const list = await api(
      'get',
      'record-deletion/patients?archived=false',
    ).expect(200);
    expect(list.body).not.toContainEqual(expect.objectContaining({ id: p.id }));
    const deleted = await api(
      'get',
      'record-deletion/patients?archived=true',
    ).expect(200);
    expect(deleted.body).toContainEqual(
      expect.objectContaining({ id: p.id, archived: true }),
    );
    await api('post', `record-deletion/patients/${p.id}/restore`).expect(201);
    expect(
      (await db.client.patient.findUniqueOrThrow({ where: { id: p.id } }))
        .deletedAt,
    ).toBeNull();
  });

  it('rejects mismatched confirmation and wrong passwords without deleting or auditing success', async () => {
    const p = await patient();
    await deletion.change('patients', p.id, clinicId, owner, false);
    await api('post', platformPath('patients', p.id, 'permanent'), ownerToken)
      .send({ password, confirmation: 'delete' })
      .expect(400);
    await api('post', platformPath('patients', p.id, 'permanent'), ownerToken)
      .send({ ...confirm, password: 'wrong-password' })
      .expect(403);
    expect(
      await db.client.patient.findUnique({ where: { id: p.id } }),
    ).not.toBeNull();
    expect(
      await db.client.auditLog.count({
        where: { entityId: p.id, action: 'PATIENTS_PERMANENTLY_DELETED' },
      }),
    ).toBe(0);
    await expect(
      deletion.permanent(
        'patients',
        p.id,
        clinicId,
        { ...owner, platformRole: null },
        confirm,
      ),
    ).rejects.toMatchObject({ status: 403 });
    await api('post', `record-deletion/patients/${p.id}/permanent`)
      .send(confirm)
      .expect(404);
  });

  it('requires archival even with a valid owner password', async () => {
    const p = await patient();
    await expect(
      deletion.permanent('patients', p.id, clinicId, owner, confirm),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('blocks pending and uncertain sends and prevents new messages to deleted patients', async () => {
    const p = await patient();
    const conversation = await db.client.conversation.create({
      data: {
        clinicId,
        patientId: p.id,
        whatsappPhoneNumberId: `phone-${suffix}`,
        lastInboundAt: new Date(),
      },
    });
    const message = await db.client.message.create({
      data: {
        clinicId,
        conversationId: conversation.id,
        direction: 'OUTBOUND',
        senderType: 'BOT',
        messageType: 'TEXT',
        textBody: 'test',
        status: 'QUEUED',
      },
    });
    await expect(
      deletion.change('patients', p.id, clinicId, owner, false),
    ).rejects.toMatchObject({ status: 409 });
    await db.client.message.update({
      where: { id: message.id },
      data: { status: 'FAILED', outboundSendState: 'UNCERTAIN' },
    });
    await expect(
      deletion.change('patients', p.id, clinicId, owner, false),
    ).rejects.toMatchObject({ status: 409 });
    await db.client.message.update({
      where: { id: message.id },
      data: {
        status: 'DELIVERED',
        outboundSendState: 'ACKNOWLEDGED',
        providerMessageId: `purged-${suffix}`,
      },
    });
    await deletion.change('patients', p.id, clinicId, owner, false);
    await expect(
      app.get(OutboundMessageService).queueMessage({
        clinicId,
        conversationId: conversation.id,
        senderType: 'BOT',
        content: { type: 'TEXT', text: 'blocked' },
      }),
    ).rejects.toThrow('PATIENT_DELETED');
    const purged = await deletion.permanent(
      'patients',
      p.id,
      clinicId,
      owner,
      confirm,
    );
    expect(purged.operation).toBe('permanent');
    expect(
      await db.client.patient.findUnique({ where: { id: p.id } }),
    ).toBeNull();
    expect(
      await db.client.conversation.findUnique({
        where: { id: conversation.id },
      }),
    ).toBeNull();
    expect(
      await db.client.message.findUnique({ where: { id: message.id } }),
    ).toBeNull();
    expect(
      await db.client.purgedMessageReference.findUnique({
        where: { clinicId_messageId: { clinicId, messageId: message.id } },
      }),
    ).toMatchObject({ providerMessageId: `purged-${suffix}` });
    const audit = await db.client.auditLog.findFirstOrThrow({
      where: { entityId: p.id, action: 'PATIENTS_PERMANENTLY_DELETED' },
    });
    expect(JSON.stringify(audit)).not.toContain(password);
  });

  it('permanently removes unused inactive doctors and services', async () => {
    const doctor = await db.client.doctor.create({
      data: {
        clinicId,
        name: 'Unused doctor',
        consultationFeeMinor: 100,
        currency: 'INR',
        defaultSlotDurationMinutes: 30,
        isActive: false,
      },
    });
    const service = await db.client.service.create({
      data: {
        clinicId,
        name: 'Unused service',
        isActive: false,
        durationMinutes: 30,
        feeMinor: 100,
        currency: 'INR',
      },
    });
    await deletion.permanent('doctors', doctor.id, clinicId, owner, confirm);
    await deletion.permanent('services', service.id, clinicId, owner, confirm);
    expect(
      await db.client.doctor.findUnique({ where: { id: doctor.id } }),
    ).toBeNull();
    expect(
      await db.client.service.findUnique({ where: { id: service.id } }),
    ).toBeNull();
  });

  it('protects active appointments and keeps doctor/service history references', async () => {
    const p = await patient();
    const doctor = await db.client.doctor.create({
      data: {
        clinicId,
        name: 'History doctor',
        consultationFeeMinor: 100,
        currency: 'INR',
        defaultSlotDurationMinutes: 30,
        isActive: false,
      },
    });
    const service = await db.client.service.create({
      data: {
        clinicId,
        name: 'History service',
        isActive: false,
        durationMinutes: 30,
        feeMinor: 100,
        currency: 'INR',
      },
    });
    const appointment = await db.client.appointment.create({
      data: {
        clinicId,
        patientId: p.id,
        doctorId: doctor.id,
        serviceId: service.id,
        startAt: new Date(Date.now() + 3600000),
        endAt: new Date(Date.now() + 7200000),
        status: 'CONFIRMED',
        feeMinor: 100,
        currency: 'INR',
        source: 'ADMIN',
        timezone: 'Asia/Kolkata',
        bookingReference: randomUUID(),
      },
    });
    await expect(
      deletion.change('patients', p.id, clinicId, owner, false),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      deletion.permanent('doctors', doctor.id, clinicId, owner, confirm),
    ).rejects.toMatchObject({ status: 409 });
    await db.client.appointment.update({
      where: { id: appointment.id },
      data: { status: 'CANCELLED' },
    });
    const grant = await db.client.appointmentPortalGrant.create({
      data: {
        clinicId,
        appointmentId: appointment.id,
        tokenHash: randomUUID().replaceAll('-', '').repeat(2),
        expiresAt: new Date(Date.now() + 86400000),
      },
    });
    const session = await db.client.appointmentPortalSession.create({
      data: {
        clinicId,
        appointmentId: appointment.id,
        grantId: grant.id,
        sessionTokenHash: randomUUID().replaceAll('-', '').repeat(2),
        absoluteExpiresAt: new Date(Date.now() + 3600000),
      },
    });
    const reminder = await db.client.reminderRecord.create({
      data: {
        clinicId,
        appointmentId: appointment.id,
        reminderType: '24_HOUR',
        scheduledFor: new Date(),
        status: 'CANCELLED',
      },
    });
    await expect(
      deletion.permanent('services', service.id, clinicId, owner, confirm),
    ).rejects.toMatchObject({ status: 409 });
    await deletion.change('patients', p.id, clinicId, owner, false);
    await deletion.permanent('patients', p.id, clinicId, owner, confirm);
    expect(
      await db.client.appointment.findUnique({ where: { id: appointment.id } }),
    ).toBeNull();
    expect(
      await db.client.appointmentPortalGrant.findUnique({
        where: { id: grant.id },
      }),
    ).toBeNull();
    expect(
      await db.client.appointmentPortalSession.findUnique({
        where: { id: session.id },
      }),
    ).toBeNull();
    expect(
      await db.client.reminderRecord.findUnique({ where: { id: reminder.id } }),
    ).toBeNull();
  });

  it('removes only staff membership while protecting owner and other-clinic identity', async () => {
    const member = await db.client.clinicUser
      .create({
        data: {
          clinicId,
          userId: readerId(),
          role: 'RECEPTIONIST',
          status: 'DISABLED',
        },
      })
      .catch(async () =>
        db.client.clinicUser.update({
          where: { clinicId_userId: { clinicId, userId: readerId() } },
          data: { status: 'DISABLED' },
        }),
      );
    await db.client.clinicUser.create({
      data: {
        clinicId: otherClinicId,
        userId: member.userId,
        role: 'RECEPTIONIST',
      },
    });
    const linked = await db.client.doctor.create({
      data: {
        clinicId,
        userId: member.userId,
        name: 'Linked identity',
        consultationFeeMinor: 100,
        currency: 'INR',
        defaultSlotDurationMinutes: 30,
      },
    });
    await deletion.permanent('staff', member.id, clinicId, owner, confirm);
    expect(
      await db.client.clinicUser.findUnique({ where: { id: member.id } }),
    ).toBeNull();
    expect(
      await db.client.user.findUnique({ where: { id: member.userId } }),
    ).not.toBeNull();
    expect(
      await db.client.clinicUser.count({
        where: { clinicId: otherClinicId, userId: member.userId },
      }),
    ).toBe(1);
    expect(
      (await db.client.doctor.findUniqueOrThrow({ where: { id: linked.id } }))
        .userId,
    ).toBeNull();
    const ownerMember = await db.client.clinicUser.findFirstOrThrow({
      where: { clinicId, role: 'OWNER' },
    });
    await expect(
      deletion.preview('staff', ownerMember.id, clinicId),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('retains audit history after permanently deleting an empty clinic', async () => {
    const clinic = await createClinic('purge');
    extraClinics.push(clinic.id);
    await deletion.change('clinics', clinic.id, '', owner, false);
    await deletion.change('clinics', clinic.id, '', owner, true);
    expect(
      (await db.client.clinic.findUniqueOrThrow({ where: { id: clinic.id } }))
        .status,
    ).toBe('INACTIVE');
    await deletion.change('clinics', clinic.id, '', owner, false);
    await deletion.permanent('clinics', clinic.id, '', owner, confirm);
    expect(
      await db.client.clinic.findUnique({ where: { id: clinic.id } }),
    ).toBeNull();
    expect(
      await db.client.auditLog.findFirst({
        where: {
          deletedClinicId: clinic.id,
          action: 'CLINICS_PERMANENTLY_DELETED',
        },
      }),
    ).toMatchObject({ clinicId: null });
  });

  it('allows an unused archived plan purge and rejects restoring immutable versions', async () => {
    const plan = await db.client.plan.create({
      data: {
        name: 'Unused plan',
        code: `deletion-${suffix}`,
        currency: 'INR',
        priceMinor: 100,
        doctorLimit: 1,
        receptionistLimit: 1,
        isActive: false,
      },
    });
    plans.push(plan.id);
    await expect(
      deletion.change('plans', plan.id, '', owner, true),
    ).rejects.toMatchObject({ status: 409 });
    await deletion.permanent('plans', plan.id, '', owner, confirm);
    expect(
      await db.client.plan.findUnique({ where: { id: plan.id } }),
    ).toBeNull();
  });

  it('keeps payment receipts and assigned plans protected', async () => {
    const clinic = await createClinic('receipts');
    extraClinics.push(clinic.id);
    const plan = await db.client.plan.create({
      data: {
        name: 'Assigned plan',
        code: `assigned-${suffix}`,
        currency: 'INR',
        priceMinor: 100,
        doctorLimit: 1,
        receptionistLimit: 1,
        isActive: false,
      },
    });
    plans.push(plan.id);
    await db.client.clinicSubscription.create({
      data: {
        clinicId: clinic.id,
        planId: plan.id,
        agreedPriceMinor: 100,
        currency: 'INR',
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 86400000),
      },
    });
    await db.client.payment.create({
      data: {
        clinicId: clinic.id,
        idempotencyKey: randomUUID(),
        amountMinor: 100,
        currency: 'INR',
        method: 'CASH',
        paidAt: new Date(),
        periodFrom: new Date(),
        periodTo: new Date(Date.now() + 86400000),
        recordedByUserId: owner.id,
      },
    });
    await deletion.change('clinics', clinic.id, '', owner, false);
    await expect(
      deletion.permanent('clinics', clinic.id, '', owner, confirm),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      deletion.permanent('plans', plan.id, '', owner, confirm),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      await db.client.payment.count({ where: { clinicId: clinic.id } }),
    ).toBe(1);
  });

  it('removes closed queue sessions when purging a clinic', async () => {
    const clinic = await createClinic('queues');
    extraClinics.push(clinic.id);
    const doctor = await db.client.doctor.create({
      data: {
        clinicId: clinic.id,
        name: 'Queue doctor',
        consultationFeeMinor: 100,
        currency: 'INR',
        defaultSlotDurationMinutes: 30,
        isActive: false,
      },
    });
    await db.client.tokenQueueSession.create({
      data: {
        clinicId: clinic.id,
        doctorId: doctor.id,
        localDate: new Date(),
        timezone: 'Asia/Kolkata',
        startsAt: new Date(Date.now() - 7200000),
        endsAt: new Date(Date.now() - 3600000),
        status: 'CLOSED',
      },
    });
    expect(
      (await deletion.preview('doctors', doctor.id, clinic.id))
        .permanentAllowed,
    ).toBe(false);
    await deletion.change('clinics', clinic.id, '', owner, false);
    await deletion.permanent('clinics', clinic.id, '', owner, confirm);
    expect(
      await db.client.tokenQueueSession.count({
        where: { clinicId: clinic.id },
      }),
    ).toBe(0);
  });

  it('ignores delayed callbacks only for known purged messages in the same clinic', async () => {
    const phoneNumberId = `callback-${suffix}`;
    const connection = await db.client.whatsAppConnection.create({
      data: {
        clinicId,
        provider: 'META',
        phoneNumberId,
        wabaId: `business-${suffix}`,
        accessTokenCiphertext: 'test-ciphertext',
        verifyTokenCiphertext: 'test-verify-ciphertext',
        tokenKeyVersion: 1,
        displayPhoneNumber: '+919876543210',
        verifyTokenHash: `hash-${suffix}`,
      },
    });
    const providerMessageId = `purged-${suffix}`;
    async function callback(providerId: string) {
      const eventKey = randomUUID();
      const event = await db.client.webhookEvent.create({
        data: {
          clinicId,
          whatsappConnectionId: connection.id,
          provider: 'META',
          eventKey,
          payloadHash: randomUUID(),
          payloadJson: {
            type: 'MESSAGE_STATUS',
            providerEventId: eventKey,
            providerMessageId: providerId,
            phoneNumberId,
            recipientE164: '+919876543210',
            occurredAt: new Date().toISOString(),
            status: 'READ',
          },
        },
      });
      return {
        clinicId,
        webhookEventId: event.id,
        whatsappConnectionId: connection.id,
      };
    }
    const known = await callback(providerMessageId);
    const processor = app.get(WebhookEventProcessor);
    await processor.process(known);
    await processor.process(known);
    expect(
      (
        await db.client.webhookEvent.findUniqueOrThrow({
          where: { id: known.webhookEventId },
        })
      ).processingStatus,
    ).toBe('PROCESSED');
    const unknown = await callback(`unknown-${suffix}`);
    await expect(processor.process(unknown)).rejects.toThrow(
      'OUTBOUND_MESSAGE_NOT_FOUND',
    );
    expect(
      await db.client.purgedMessageReference.count({
        where: { clinicId: otherClinicId, providerMessageId },
      }),
    ).toBe(0);
    await db.client.webhookEvent.deleteMany({
      where: { whatsappConnectionId: connection.id },
    });
    await db.client.whatsAppConnection.delete({ where: { id: connection.id } });
  });

  it('revalidates account state and the persisted password for every permanent request', async () => {
    const p = await patient();
    await deletion.change('patients', p.id, clinicId, owner, false);
    const original = await db.client.user.findUniqueOrThrow({
      where: { id: owner.id },
    });
    try {
      await db.client.user.update({
        where: { id: owner.id },
        data: { mustChangePassword: true },
      });
      await expect(
        deletion.permanent('patients', p.id, clinicId, owner, confirm),
      ).rejects.toMatchObject({ status: 403 });
      await db.client.user.update({
        where: { id: owner.id },
        data: {
          mustChangePassword: false,
          passwordHash: await new PasswordHasher().hash(
            'new-current-test-password',
          ),
        },
      });
      await expect(
        deletion.permanent('patients', p.id, clinicId, owner, confirm),
      ).rejects.toMatchObject({ status: 403 });
      await db.client.user.update({
        where: { id: owner.id },
        data: { passwordHash: original.passwordHash, platformRole: null },
      });
      await expect(
        deletion.permanent('patients', p.id, clinicId, owner, confirm),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      await db.client.user.update({
        where: { id: owner.id },
        data: {
          passwordHash: original.passwordHash,
          platformRole: original.platformRole,
          mustChangePassword: false,
        },
      });
    }
    expect(
      await db.client.patient.findUnique({ where: { id: p.id } }),
    ).not.toBeNull();
  });

  it('throttles repeated permanent deletion password attempts', async () => {
    const p = await patient();
    await deletion.change('patients', p.id, clinicId, owner, false);
    const responses = [];
    for (let attempt = 0; attempt < 6; attempt += 1)
      responses.push(
        await api(
          'post',
          platformPath('patients', p.id, 'permanent'),
          ownerToken,
        ).send({ ...confirm, password: 'incorrect-password' }),
      );
    expect(responses.some((response) => response.status === 429)).toBe(true);
    expect(
      responses.every((response) => [403, 429].includes(response.status)),
    ).toBe(true);
    expect(
      await db.client.patient.findUnique({ where: { id: p.id } }),
    ).not.toBeNull();
  });

  it('paginates deleted patients without losing records after the first page', async () => {
    await db.client.patient.createMany({
      data: Array.from({ length: 251 }, (_, i) => ({
        clinicId,
        name: `Paged ${String(i)}`,
        whatsappE164: `+9199${suffix}${String(i)}`,
        deletedAt: new Date(),
      })),
    });
    const first = await deletion.list('patients', clinicId, true);
    expect(first).toHaveLength(250);
    const next = await deletion.list(
      'patients',
      clinicId,
      true,
      first[249]?.id,
    );
    expect(next.length).toBeGreaterThan(0);
    const all = [...first, ...next];
    expect(new Set(all.map((p) => p.id)).size).toBe(all.length);
  });

  it('prevents booking and patient removal from both succeeding under concurrency', async () => {
    const date = DateTime.now().setZone('Asia/Kolkata').plus({ days: 3 });
    const doctor = await db.client.doctor.create({
      data: {
        clinicId,
        name: 'Concurrent deletion doctor',
        consultationFeeMinor: 100,
        currency: 'INR',
        defaultSlotDurationMinutes: 30,
        scheduleMode: 'CUSTOM',
      },
    });
    await db.client.doctorWeeklySchedule.create({
      data: {
        clinicId,
        doctorId: doctor.id,
        weekday: date.weekday % 7,
        startLocalTime: new Date('1970-01-01T09:00:00Z'),
        endLocalTime: new Date('1970-01-01T17:00:00Z'),
      },
    });
    const service = await db.client.service.create({
      data: {
        clinicId,
        name: 'Concurrent deletion consultation',
        durationMinutes: 30,
        currency: 'INR',
      },
    });
    await db.client.doctorService.create({
      data: { clinicId, doctorId: doctor.id, serviceId: service.id },
    });
    for (let i = 0; i < 4; i += 1) {
      const p = await patient();
      const [archive, booking] = await Promise.all([
        api('post', `record-deletion/patients/${p.id}/archive`),
        api('post', 'appointments').send({
          doctorId: doctor.id,
          patientId: p.id,
          serviceId: service.id,
          startAt: date
            .startOf('day')
            .set({ hour: 10 + i })
            .toUTC()
            .toISO(),
        }),
      ]);
      expect([archive.status, booking.status]).not.toEqual([201, 201]);
      const persisted = await db.client.patient.findUniqueOrThrow({
        where: { id: p.id },
      });
      const active = await db.client.appointment.count({
        where: { patientId: p.id, status: { in: ['CONFIRMED', 'HELD'] } },
      });
      expect(persisted.deletedAt !== null && active > 0).toBe(false);
      expect([201, 409]).toContain(archive.status);
      expect([201, 404, 409]).toContain(booking.status);
    }
    const removed = await patient();
    await deletion.change('patients', removed.id, clinicId, owner, false);
    await api('post', 'appointments')
      .send({
        doctorId: doctor.id,
        patientId: removed.id,
        serviceId: service.id,
        startAt: date.startOf('day').set({ hour: 15 }).toUTC().toISO(),
      })
      .expect(404);
  });

  it('blocks active Portfolio meetings and permanently purges Portfolio PII without FK orphans (SEC-003)', async () => {
    const meetingTypeId = randomUUID();
    const calendar = await db.client.portfolioCalendar.create({
      data: {
        clinicId,
        timezone: 'Asia/Kolkata',
        policyJson: {
          mode: 'OWNER_APPROVAL',
          meetingTypes: [
            {
              id: meetingTypeId,
              name: 'Discovery Call',
              durationMinutes: 30,
              enabled: true,
            },
          ],
        },
      },
    });
    const p = await patient();
    await deletion.change('patients', p.id, clinicId, owner, false);

    const futureStart = DateTime.now().plus({ days: 2 }).toUTC().toJSDate();
    const futureEnd = DateTime.now()
      .plus({ days: 2, minutes: 30 })
      .toUTC()
      .toJSDate();
    const activeMeeting = await db.client.portfolioMeeting.create({
      data: {
        clinicId,
        calendarId: calendar.id,
        meetingTypeId,
        customerName: p.name ?? 'Portfolio Lead',
        customerPhone: p.whatsappE164,
        startsAt: futureStart,
        endsAt: futureEnd,
        reservedStartsAt: futureStart,
        reservedEndsAt: futureEnd,
        status: 'CONFIRMED',
        idempotencyKey: `sec003-active-${randomUUID()}`,
      },
    });
    const blocked = await deletion.preview('patients', p.id, clinicId);
    expect(blocked.permanentAllowed).toBe(false);
    expect(blocked.relatedRecords.activePortfolioMeetings).toBe(1);
    await expect(
      deletion.permanent('patients', p.id, clinicId, owner, confirm),
    ).rejects.toThrow();

    await db.client.portfolioMeeting.update({
      where: { id: activeMeeting.id },
      data: { status: 'CANCELLED' },
    });

    const conversation = await db.client.conversation.create({
      data: {
        clinicId,
        patientId: p.id,
        whatsappPhoneNumberId: '880011223344',
        mode: 'BOT',
        botState: 'START',
      },
    });
    const inbound = await db.client.message.create({
      data: {
        clinicId,
        conversationId: conversation.id,
        direction: 'INBOUND',
        senderType: 'PATIENT',
        messageType: 'TEXT',
        status: 'DELIVERED',
        textBody: 'Hi, my budget is 5000 USD',
        providerMessageId: `wamid.sec003.${randomUUID()}`,
      },
    });
    const turn = await db.client.conversationTurn.create({
      data: {
        clinicId,
        conversationId: conversation.id,
        contactId: p.id,
        status: 'COMPLETED',
      },
    });
    await db.client.conversationTurnInput.create({
      data: {
        clinicId,
        conversationId: conversation.id,
        turnId: turn.id,
        messageId: inbound.id,
        position: 0,
      },
    });
    await db.client.portfolioTurnAdmission.create({
      data: {
        clinicId,
        conversationId: conversation.id,
        contactId: p.id,
        messageId: inbound.id,
        engineVersion: 2,
        runtimeRevision: 1,
        state: 'ASSIGNED',
        turnId: turn.id,
      },
    });
    const inquiry = await db.client.portfolioInquiry.create({
      data: {
        clinicId,
        contactId: p.id,
        conversationId: conversation.id,
        customerPhone: p.whatsappE164,
        customerName: 'Portfolio Lead',
        subject: 'Website redesign',
        events: {
          create: {
            sourceMessageId: `evt-sec003-${randomUUID()}`,
            content: 'Website redesign',
            receivedAt: new Date(),
          },
        },
      },
    });
    await db.client.customerMemoryFact.create({
      data: {
        clinicId,
        contactId: p.id,
        inquiryId: inquiry.id,
        conversationId: conversation.id,
        sourceTurnId: turn.id,
        field: 'budget',
        value: { kind: 'CUSTOMER_STATED_TEXT', text: '5000 USD' },
        provenance: 'CUSTOMER_STATED',
        sourceSpans: [],
        observedAt: new Date(),
        revision: 1,
        memoryEpoch: 0,
        idempotencyKey: `sec003-fact-${randomUUID()}`,
      },
    });
    await db.client.customerMemoryTombstone.create({
      data: {
        clinicId,
        contactId: p.id,
        inquiryId: inquiry.id,
        field: 'customerName',
        sourceWatermark: new Date(),
        memoryEpoch: 1,
        actorKind: 'CUSTOMER',
      },
    });
    await db.client.portfolioObjectiveEvidence.create({
      data: {
        clinicId,
        contactId: p.id,
        conversationId: conversation.id,
        sourceTurnId: turn.id,
        sourceMessageId: inbound.id,
        sourceSpanId: 'span-sec003',
        inquiryId: inquiry.id,
        startUtf16: 0,
        endUtf16: 10,
        observedAt: new Date(),
      },
    });
    await db.client.responseObligation.create({
      data: {
        clinicId,
        contactId: p.id,
        conversationId: conversation.id,
        sourceTurnId: turn.id,
        inquiryId: inquiry.id,
        sourceSpanId: 'span-sec003',
        sourceMessageId: inbound.id,
        startUtf16: 0,
        endUtf16: 10,
        kind: 'CUSTOMER_REQUEST',
        state: 'OPEN',
      },
    });

    const purged = await deletion.permanent(
      'patients',
      p.id,
      clinicId,
      owner,
      confirm,
    );
    expect(purged.operation).toBe('permanent');

    expect(
      await db.client.patient.findUnique({ where: { id: p.id } }),
    ).toBeNull();
    expect(
      await db.client.portfolioInquiry.count({
        where: { clinicId, OR: [{ contactId: p.id }, { id: inquiry.id }] },
      }),
    ).toBe(0);
    expect(
      await db.client.customerMemoryFact.count({
        where: { clinicId, contactId: p.id },
      }),
    ).toBe(0);
    expect(
      await db.client.customerMemoryTombstone.count({
        where: { clinicId, contactId: p.id },
      }),
    ).toBe(0);
    expect(
      await db.client.portfolioMeeting.count({
        where: { clinicId, customerPhone: p.whatsappE164 },
      }),
    ).toBe(0);
    expect(
      await db.client.portfolioTurnAdmission.count({
        where: { clinicId, contactId: p.id },
      }),
    ).toBe(0);
  });
});
