import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  createPortalCredential,
  hashPortalCredential,
  PORTAL_GRANT_RETENTION_DAYS,
} from '@clinic/security';
import { portalTokenSchema } from '@clinic/contracts';
import { z } from 'zod';
import {
  notificationJobSchema,
  notificationPointerSchema,
  notificationSnapshot,
} from './notification-records.js';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import type { FirebaseBotReplyService } from '../whatsapp/bot-reply.service.js';
import { FirebaseEntitlementService } from '../billing/entitlement.service.js';
import { AppointmentReader } from '../appointments/appointment-reader.js';
import {
  nativePatientSchema,
  patientQueueEntrySchema,
  patientQueueSessionSchema,
} from '../patients/patient-records.js';
import {
  portalGrantSchema,
  portalPointerSchema,
  portalTokenClaimSchema,
  portalError,
  portalOrigin,
} from './portal-records.js';

/** Private grant plans. Raw credentials are returned once and are never persisted or audited. */
export class FirebasePortalGrantService {
  readonly origin: string;
  readonly entitlements: FirebaseEntitlementService;
  constructor(
    readonly db: Firestore,
    readonly access: FirebaseAccessService,
    config: { baseUrl: string; mode: 'emulator' | 'staging' | 'production' },
    readonly inputs: FirebaseBotReplyService,
    readonly now = () => new Date(),
  ) {
    this.origin = portalOrigin(config.baseUrl, config.mode);
    this.entitlements = new FirebaseEntitlementService(db, () =>
      now().getTime(),
    );
  }
  pointer(cid: string, aid: string) {
    return this.db.doc(`clinics/${cid}/portalAccess/${aid}`);
  }
  grant(cid: string, id: string) {
    return this.db.doc(`clinics/${cid}/portalGrants/${id}`);
  }

  async appointmentWithin(
    tx: ConditionalTransaction,
    cid: string,
    aid: string,
    patientId?: string,
  ) {
    const root = this.db.doc('clinics/' + cid);
    const clinic = z
      .object({
        id: z.uuid(),
        status: z.string(),
        deletedAt: z.iso.datetime().nullable(),
      })
      .safeParse((await tx.get(root)).data());
    if (
      !clinic.success ||
      clinic.data.id !== cid ||
      clinic.data.status !== 'ACTIVE' ||
      clinic.data.deletedAt !== null
    )
      throw portalError();
    await this.entitlements.assertFeatures(tx, cid, ['appointments']);
    const appointment = await new AppointmentReader(this.db, tx, cid).load(aid);
    const patient = nativePatientSchema.parse(
      (
        await tx.get(
          this.db.doc(`clinics/${cid}/patients/${appointment.patientId}`),
        )
      ).data(),
    );
    if (
      patient.clinicId !== cid ||
      patient.id !== appointment.patientId ||
      patient.status !== 'ACTIVE' ||
      patient.deletedAt !== null ||
      (patientId !== undefined && patientId !== patient.id)
    )
      throw portalError();
    let accessEnd = appointment.endAt;
    if (appointment.bookingMode === 'TOKEN_QUEUE') {
      if (!appointment.tokenQueueEntryId || !appointment.tokenQueueSessionId)
        throw portalError();
      const entry = patientQueueEntrySchema.parse(
        (
          await tx.get(
            this.db.doc(
              `clinics/${cid}/tokenQueueEntries/${appointment.tokenQueueEntryId}`,
            ),
          )
        ).data(),
      );
      const session = patientQueueSessionSchema.parse(
        (
          await tx.get(
            this.db.doc(
              `clinics/${cid}/tokenQueueSessions/${appointment.tokenQueueSessionId}`,
            ),
          )
        ).data(),
      );
      if (
        entry.clinicId !== cid ||
        entry.id !== appointment.tokenQueueEntryId ||
        entry.appointmentId !== aid ||
        entry.queueSessionId !== session.id ||
        session.id !== appointment.tokenQueueSessionId ||
        session.clinicId !== cid ||
        session.doctorId !== appointment.doctorId
      )
        throw portalError();
      accessEnd = session.endsAt;
    }
    return {
      appointment,
      patient,
      expiresAt: new Date(
        Date.parse(accessEnd) + PORTAL_GRANT_RETENTION_DAYS * 86400000,
      ).toISOString(),
    };
  }

  async prepareStaffIssue(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    cid: string,
    rawId: unknown,
    status: 'ACTIVE' | 'PENDING' = 'ACTIVE',
  ) {
    const id = z.uuid().safeParse(rawId);
    if (!id.success) throw portalError('PORTAL_INPUT_INVALID', 400);
    const staff = await this.access.clinic(tx, actor, cid, [
      'APPOINTMENT_WRITE',
    ]);
    if (staff.role === 'DOCTOR')
      throw portalError('PORTAL_STAFF_ACCESS_DENIED', 403);
    const data = await this.appointmentWithin(tx, cid, id.data);
    return this.issue(
      tx,
      cid,
      data,
      { type: 'USER', userId: actor.user.id },
      status,
    );
  }
  async preparePatientIssue(
    tx: ConditionalTransaction,
    cid: string,
    sourceId: unknown,
    rawId: unknown,
    status: 'ACTIVE' | 'PENDING' = 'ACTIVE',
  ) {
    const id = z.uuid().safeParse(rawId);
    if (!id.success) throw portalError('PORTAL_INPUT_INVALID', 400);
    const source = await this.inputs.inputWithin(tx, cid, sourceId);
    const data = await this.appointmentWithin(
      tx,
      cid,
      id.data,
      source.patient.id,
    );
    return this.issue(
      tx,
      cid,
      data,
      { type: 'PATIENT', sourceId: source.job.id },
      status,
    );
  }
  async prepareNotificationIssue(
    tx: ConditionalTransaction,
    cid: string,
    notificationId: string,
  ) {
    const job = notificationJobSchema.parse(
      (
        await tx.get(
          this.db.doc(
            'appointmentNotificationJobs/' + z.uuid().parse(notificationId),
          ),
        )
      ).data(),
    );
    const pointer = notificationPointerSchema.parse(
      (
        await tx.get(
          this.db.doc(
            `clinics/${cid}/appointmentNotificationState/${job.appointmentId}`,
          ),
        )
      ).data(),
    );
    const data = await this.appointmentWithin(
      tx,
      cid,
      job.appointmentId,
      job.patientId,
    );
    if (
      job.id !== notificationId ||
      job.clinicId !== cid ||
      job.messageId !== null ||
      pointer.clinicId !== cid ||
      pointer.appointmentId !== job.appointmentId ||
      pointer.patientId !== job.patientId ||
      pointer.currentJobId !== notificationId ||
      !job.workPending ||
      data.appointment.status !== 'CONFIRMED' ||
      data.appointment.startAt <= this.now().toISOString() ||
      notificationSnapshot(data.appointment) !== job.snapshot
    )
      throw portalError('APPOINTMENT_LINK_SUPERSEDED', 409);
    return this.issue(
      tx,
      cid,
      data,
      { type: 'SYSTEM', notificationId },
      'PENDING',
    );
  }
  private async issue(
    tx: ConditionalTransaction,
    cid: string,
    data: Awaited<ReturnType<FirebasePortalGrantService['appointmentWithin']>>,
    actor:
      | { type: 'USER'; userId: string }
      | { type: 'PATIENT'; sourceId: string }
      | { type: 'SYSTEM'; notificationId: string },
    status: 'ACTIVE' | 'PENDING',
  ) {
    if (data.expiresAt <= this.now().toISOString()) throw portalError();
    const aid = data.appointment.id,
      ref = this.pointer(cid, aid),
      doc = await tx.get(ref);
    const pointer = doc.exists ? portalPointerSchema.parse(doc.data()) : null;
    if (
      pointer &&
      (pointer.clinicId !== cid ||
        pointer.appointmentId !== aid ||
        pointer.patientId !== data.patient.id)
    )
      throw portalError();
    const replacing = [
      ...new Set(
        [
          pointer?.pendingGrantId,
          ...(status === 'ACTIVE' ? [pointer?.activeGrantId] : []),
        ].filter((id): id is string => typeof id === 'string'),
      ),
    ];
    const old: z.infer<typeof portalGrantSchema>[] = [];
    for (const id of replacing) {
      const row = portalGrantSchema.parse(
        (await tx.get(this.grant(cid, id))).data(),
      );
      if (
        row.id !== id ||
        row.clinicId !== cid ||
        row.appointmentId !== aid ||
        row.patientId !== data.patient.id
      )
        throw portalError();
      old.push(row);
    }
    const token = createPortalCredential(),
      hash = hashPortalCredential(token),
      id = randomUUID(),
      at = this.now().toISOString();
    const claim = this.db.doc('portalTokenClaims/' + hash);
    if ((await tx.get(claim)).exists)
      throw new Error('PORTAL_CREDENTIAL_COLLISION');
    const grant = portalGrantSchema.parse({
      id,
      clinicId: cid,
      appointmentId: aid,
      patientId: data.patient.id,
      tokenHash: hash,
      status,
      createdAt: at,
      expiresAt: data.expiresAt,
      revokedAt: null,
    });
    const url = new URL('/a', this.origin);
    url.hash = 'p=' + token;
    return {
      grantId: id,
      portalToken: token,
      portalUrl: url.toString(),
      expiresAt: grant.expiresAt,
      apply: () => {
        for (const row of old)
          tx.update(this.grant(cid, row.id), {
            status: 'REVOKED',
            revokedAt: at,
          });
        tx.create(this.grant(cid, id), grant);
        tx.create(claim, {
          clinicId: cid,
          appointmentId: aid,
          patientId: data.patient.id,
          grantId: id,
        });
        tx.set(
          ref,
          portalPointerSchema.parse({
            clinicId: cid,
            appointmentId: aid,
            patientId: data.patient.id,
            activeGrantId:
              status === 'ACTIVE' ? id : (pointer?.activeGrantId ?? null),
            pendingGrantId: status === 'PENDING' ? id : null,
            revision: randomUUID(),
            updatedAt: at,
          }),
        );
        tx.update(this.db.doc('clinics/' + cid), {
          _portalFence: randomUUID(),
        });
        tx.create(this.db.doc(`clinics/${cid}/auditLogs/${randomUUID()}`), {
          clinicId: cid,
          actorType: actor.type,
          actorUserId: actor.type === 'USER' ? actor.userId : null,
          action:
            status === 'PENDING'
              ? 'PORTAL_GRANT_REPLACEMENT_STAGED'
              : pointer?.activeGrantId
                ? 'PORTAL_GRANT_ROTATED'
                : 'PORTAL_GRANT_ISSUED',
          entityType: 'APPOINTMENT_PORTAL_GRANT',
          entityId: id,
          after: {
            appointmentId: aid,
            grantId: id,
            status,
            expiresAt: grant.expiresAt,
            ...(actor.type === 'PATIENT'
              ? { sourceAutomationJobId: actor.sourceId }
              : {}),
            ...(actor.type === 'SYSTEM'
              ? { notificationId: actor.notificationId }
              : {}),
          },
          createdAt: at,
        });
      },
    };
  }

  async resolveWithin(tx: ConditionalTransaction, rawToken: unknown) {
    const token = portalTokenSchema.safeParse(rawToken);
    if (!token.success) throw portalError();
    const hash = hashPortalCredential(token.data),
      doc = await tx.get(this.db.doc('portalTokenClaims/' + hash));
    if (!doc.exists) throw portalError();
    const claim = portalTokenClaimSchema.parse(doc.data());
    const grant = portalGrantSchema.parse(
      (await tx.get(this.grant(claim.clinicId, claim.grantId))).data(),
    );
    return this.activeWithin(tx, grant, claim, hash);
  }
  async activeWithin(
    tx: ConditionalTransaction,
    grant: z.infer<typeof portalGrantSchema>,
    scope: z.infer<typeof portalTokenClaimSchema>,
    hash = grant.tokenHash,
  ) {
    if (
      grant.clinicId !== scope.clinicId ||
      grant.appointmentId !== scope.appointmentId ||
      grant.patientId !== scope.patientId ||
      grant.id !== scope.grantId ||
      grant.tokenHash !== hash ||
      grant.status !== 'ACTIVE' ||
      grant.revokedAt !== null ||
      grant.createdAt > this.now().toISOString() ||
      grant.expiresAt <= this.now().toISOString()
    )
      throw portalError();
    const pointer = portalPointerSchema.parse(
      (await tx.get(this.pointer(grant.clinicId, grant.appointmentId))).data(),
    );
    if (
      pointer.activeGrantId !== grant.id ||
      pointer.clinicId !== grant.clinicId ||
      pointer.appointmentId !== grant.appointmentId ||
      pointer.patientId !== grant.patientId
    )
      throw portalError();
    const current = await this.appointmentWithin(
      tx,
      grant.clinicId,
      grant.appointmentId,
      grant.patientId,
    );
    if (current.expiresAt <= this.now().toISOString()) throw portalError();
    return { ...current, grant };
  }
  async revoke(actor: FirebaseActor, cid: string, rawId: unknown) {
    const id = z.uuid().safeParse(rawId);
    if (!id.success) throw portalError('PORTAL_INPUT_INVALID', 400);
    return conditionalTransaction(this.db, async (tx) => {
      const staff = await this.access.clinic(tx, actor, cid, [
        'APPOINTMENT_WRITE',
      ]);
      if (staff.role === 'DOCTOR')
        throw portalError('PORTAL_STAFF_ACCESS_DENIED', 403);
      const appointment = await new AppointmentReader(this.db, tx, cid).load(
        id.data,
      );
      const ref = this.pointer(cid, id.data),
        doc = await tx.get(ref);
      if (!doc.exists) return;
      const pointer = portalPointerSchema.parse(doc.data());
      if (
        pointer.clinicId !== cid ||
        pointer.appointmentId !== id.data ||
        pointer.patientId !== appointment.patientId
      )
        throw portalError();
      const ids = [
        ...new Set(
          [pointer.activeGrantId, pointer.pendingGrantId].filter(
            (value): value is string => value !== null,
          ),
        ),
      ];
      const grants = [];
      for (const gid of ids) {
        const row = portalGrantSchema.parse(
          (await tx.get(this.grant(cid, gid))).data(),
        );
        if (
          row.id !== gid ||
          row.clinicId !== cid ||
          row.appointmentId !== id.data ||
          row.patientId !== appointment.patientId
        )
          throw portalError();
        grants.push(row);
      }
      const at = this.now().toISOString();
      for (const row of grants)
        tx.update(this.grant(cid, row.id), {
          status: 'REVOKED',
          revokedAt: at,
        });
      tx.set(ref, {
        ...pointer,
        activeGrantId: null,
        pendingGrantId: null,
        revision: randomUUID(),
        updatedAt: at,
      });
      tx.update(this.db.doc('clinics/' + cid), { _portalFence: randomUUID() });
      tx.create(this.db.doc(`clinics/${cid}/auditLogs/${randomUUID()}`), {
        clinicId: cid,
        actorType: 'USER',
        actorUserId: actor.user.id,
        action: 'PORTAL_GRANT_REVOKED',
        entityType: 'APPOINTMENT',
        entityId: id.data,
        createdAt: at,
      });
    });
  }
}
