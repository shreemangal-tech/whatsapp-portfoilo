import { randomUUID } from 'node:crypto';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import { z } from 'zod';
import {
  createPatientSchema,
  patientListQuerySchema,
  patientSummarySchema,
  patientDetailSchema,
  patientPresentationStart,
  patientHistory,
  type ClinicPermission,
} from '@clinic/contracts';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { BackendError } from '../errors.js';
import {
  nativePatientSchema,
  patientPhoneKey,
  patientPhoneClaimSchema,
  type NativePatient,
} from './patient-records.js';
import { PatientHistoryReader } from './patient-history.reader.js';

const missing = () =>
  new BackendError(
    404,
    'PATIENT_NOT_FOUND',
    'Patient was not found in this clinic.',
  );
const invalid = () =>
  new BackendError(400, 'INVALID_PATIENT_INPUT', 'Patient data is invalid.');
const inconsistent = () =>
  new BackendError(
    503,
    'PATIENT_IDENTITY_INCONSISTENT',
    'Patient identity records are inconsistent.',
  );
const mismatch = () =>
  new BackendError(
    403,
    'TENANT_MISMATCH',
    'The requested resource does not belong to this clinic.',
  );

export class FirebasePatientsService {
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly now = () => new Date(),
  ) {}

  async create(actor: FirebaseActor, clinicId: string, raw: unknown) {
    const parsed = createPatientSchema.strict().safeParse(raw);
    if (!parsed.success) throw invalid();
    const id = randomUUID();
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['PATIENT_WRITE']);
      const gate = this.db.doc(`clinics/${clinicId}`),
        claimRef = this.db.doc(
          `${gate.path}/patientPhones/${patientPhoneKey(parsed.data.whatsappE164)}`,
        );
      const claimDoc = await tx.get(claimRef);
      const duplicates = (
        await tx.query(
          this.db
            .collection(`${gate.path}/patients`)
            .where('whatsappE164', '==', parsed.data.whatsappE164)
            .limit(2),
          gate,
        )
      ).docs;
      if (duplicates.length > 1) throw inconsistent();
      const duplicate = duplicates[0];
      const candidate =
        duplicate === undefined
          ? null
          : nativePatientSchema.safeParse(duplicate.data());
      if (candidate !== null && !candidate.success) throw inconsistent();
      const existing = candidate === null ? null : candidate.data;
      if (
        existing !== null &&
        (existing.id !== duplicate?.id || existing.clinicId !== clinicId)
      )
        throw mismatch();
      if (claimDoc.exists) {
        const parsedClaim = patientPhoneClaimSchema.safeParse(claimDoc.data());
        if (!parsedClaim.success) throw inconsistent();
        const claim = parsedClaim.data;
        if (claim.clinicId !== clinicId) throw mismatch();
        if (claim.patientId !== existing?.id) throw inconsistent();
      }
      if (existing !== null)
        throw new BackendError(
          409,
          'PATIENT_ALREADY_EXISTS',
          'A patient with this WhatsApp number already exists in this clinic.',
          { patientId: existing.id },
        );
      const at = this.now().toISOString();
      const patient = nativePatientSchema.parse({
        ...parsed.data,
        id,
        clinicId,
        name: parsed.data.name,
        email: parsed.data.email ?? null,
        status: 'ACTIVE',
        firstSeenAt: at,
        lastSeenAt: at,
        createdAt: at,
        updatedAt: at,
        deletedAt: null,
      });
      tx.create(this.db.doc(`${gate.path}/patients/${id}`), patient);
      tx.create(claimRef, { clinicId, patientId: id });
      tx.update(gate, { _patientFence: randomUUID() });
      tx.create(this.db.doc(`${gate.path}/auditLogs/${randomUUID()}`), {
        clinicId,
        actorUserId: actor.user.id,
        action: 'PATIENT_CREATED',
        entityType: 'PATIENT',
        entityId: id,
        before: {},
        after: {
          name: patient.name,
          email: patient.email,
          status: patient.status,
          whatsappE164: patient.whatsappE164,
        },
        createdAt: at,
      });
      return this.summary(patient, 0, null, null);
    });
  }

  async list(actor: FirebaseActor, clinicId: string, raw: unknown = {}) {
    const parsed = patientListQuerySchema.safeParse(raw);
    if (!parsed.success)
      throw new BackendError(
        400,
        'INVALID_PATIENT_QUERY',
        'Patient search is invalid.',
      );
    const term = parsed.data.search?.trim() ?? '',
      folded = term.toLowerCase();
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['PATIENT_READ']);
      const gate = this.db.doc(`clinics/${clinicId}`);
      const base = this.db
        .collection(`${gate.path}/patients`)
        .where('deletedAt', '==', null)
        .orderBy('lastSeenAt', 'desc')
        .orderBy(FieldPath.documentId(), 'asc')
        .limit(250);
      const selected = new Map<string, NativePatient>();
      let query = base;
      for (;;) {
        const page = await tx.gatedSnapshot(query, gate);
        for (const doc of page.docs) {
          const row = nativePatientSchema.parse(doc.data());
          if (row.id !== doc.id || row.clinicId !== clinicId) throw mismatch();
          if (
            !term ||
            row.whatsappE164.includes(term) ||
            row.name?.toLowerCase().includes(folded) ||
            row.email?.toLowerCase().includes(folded)
          )
            selected.set(row.id, row);
          if (selected.size === 250) break;
        }
        if (selected.size === 250 || page.docs.length < 250) break;
        const last = page.docs.at(-1);
        if (!last) throw inconsistent();
        query = base.startAfter(last);
      }
      const patients = [...selected.values()];
      const result = [];
      const history = new PatientHistoryReader(this.db, tx, clinicId),
        nowMillis = this.now().getTime();
      // Bound parallel persistence work while preserving directory order.
      for (let offset = 0; offset < patients.length; offset += 10)
        result.push(
          ...(await Promise.all(
            patients.slice(offset, offset + 10).map(async (patient) => {
              const count = await history.count(patient.id);
              if (count === 0) return this.summary(patient, 0, null, null);
              const [next, previous] = await Promise.all([
                history.preview(patient.id, 'next', nowMillis),
                history.preview(patient.id, 'previous', nowMillis),
              ]);
              return this.summary(patient, count, next, previous);
            }),
          )),
        );
      return result;
    });
  }

  async get(actor: FirebaseActor, clinicId: string, patientId: string) {
    if (!z.uuid().safeParse(patientId).success) throw invalid();
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId, ['PATIENT_READ']);
      const doc = await tx.get(
        this.db.doc(`clinics/${clinicId}/patients/${patientId}`),
      );
      if (!doc.exists) throw missing();
      const patient = nativePatientSchema.parse(doc.data());
      if (patient.id !== patientId || patient.clinicId !== clinicId)
        throw mismatch();
      const reader = new PatientHistoryReader(this.db, tx, clinicId);
      const [count, appointments, conversations] = await Promise.all([
        reader.count(patientId),
        reader.latest(patientId),
        tx.gatedSnapshot(
          this.db
            .collection(`clinics/${clinicId}/conversations`)
            .where('patientId', '==', patientId)
            .orderBy('updatedAt', 'desc')
            .orderBy(FieldPath.documentId(), 'desc')
            .limit(1),
          this.db.doc(`clinics/${clinicId}`),
        ),
      ]);
      const conversationDoc = conversations.docs[0];
      let conversationId: string | null = null;
      if (conversationDoc) {
        const row = z
          .object({
            id: z.uuid(),
            clinicId: z.uuid(),
            patientId: z.uuid(),
            updatedAt: z.iso.datetime(),
          })
          .parse(conversationDoc.data());
        if (
          row.id !== conversationDoc.id ||
          row.patientId !== patientId ||
          row.clinicId !== clinicId
        )
          throw mismatch();
        conversationId = row.id;
      }
      const projection = patientHistory(appointments, this.now().getTime());
      const next = projection.upcomingAppointments[0],
        previous = projection.lastAppointment;
      return patientDetailSchema.parse({
        ...patient,
        appointmentCount: count,
        conversationId,
        doctorsSeen: projection.doctorsSeen,
        servicesUsed: projection.servicesUsed,
        upcomingAppointments: projection.upcomingAppointments,
        previousAppointments: projection.previousAppointments,
        nextAppointmentAt:
          next === undefined ? null : patientPresentationStart(next),
        lastAppointmentAt:
          previous === undefined ? null : patientPresentationStart(previous),
        lastDoctor: previous?.doctor ?? null,
      });
    });
  }
  private summary(
    patient: NativePatient,
    count: number,
    next: Awaited<ReturnType<PatientHistoryReader['preview']>>,
    previous: Awaited<ReturnType<PatientHistoryReader['preview']>>,
  ) {
    return patientSummarySchema.parse({
      ...patient,
      appointmentCount: count,
      nextAppointmentAt:
        next === null
          ? null
          : patientPresentationStart({
              ...next.record,
              tokenQueue: next.tokenQueue,
            }),
      lastAppointmentAt:
        previous === null
          ? null
          : patientPresentationStart({
              ...previous.record,
              tokenQueue: previous.tokenQueue,
            }),
      lastDoctor: previous?.doctor ?? null,
    });
  }
  private async scope(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
    permissions: readonly ClinicPermission[],
  ) {
    if (!clinicId)
      throw new BackendError(
        400,
        'CLINIC_CONTEXT_REQUIRED',
        'A valid clinic context is required.',
      );
    return this.access.clinic(tx, actor, clinicId, permissions);
  }
}
