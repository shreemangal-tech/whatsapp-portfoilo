import {
  FieldPath,
  type Firestore,
  type Query,
} from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import {
  patientAppointmentSummarySchema,
  patientDirectoryUpcoming,
  patientDirectoryPrevious,
  type PatientAppointmentSummary,
} from '@clinic/contracts';
import { BackendError } from '../errors.js';
import {
  patientAppointmentRecordSchema,
  patientCatalogReferenceSchema,
  patientQueueEntrySchema,
  patientQueueSessionSchema,
  type PatientAppointmentRecord,
} from './patient-records.js';

const columns = [
  'id',
  'clinicId',
  'patientId',
  'doctorId',
  'serviceId',
  'bookingMode',
  'bookingReference',
  'startAt',
  'endAt',
  'status',
  'tokenQueueEntryId',
  'tokenQueueSessionId',
];
const inconsistent = () =>
  new BackendError(
    503,
    'PATIENT_HISTORY_INCONSISTENT',
    'Patient history references are incomplete.',
  );
const mismatch = () =>
  new BackendError(
    403,
    'TENANT_MISMATCH',
    'The requested resource does not belong to this clinic.',
  );

/** Caller authorizes the clinic first. All referenced writers maintain its gate. */
export class PatientHistoryReader {
  constructor(
    private readonly db: Firestore,
    private readonly tx: ConditionalTransaction,
    private readonly clinicId: string,
  ) {}
  private get gate() {
    return this.db.doc(`clinics/${this.clinicId}`);
  }
  private query(patientId: string) {
    return this.db
      .collection(`${this.gate.path}/appointments`)
      .where('patientId', '==', patientId);
  }
  async count(patientId: string) {
    return this.tx.count(this.query(patientId), this.gate);
  }
  async latest(patientId: string) {
    const rows = await this.rows(
      this.query(patientId)
        .orderBy('startAt', 'desc')
        .orderBy(FieldPath.documentId(), 'desc')
        .limit(100),
      patientId,
    );
    const result: PatientAppointmentSummary[] = [];
    for (const row of rows) result.push(await this.serialize(row));
    return result;
  }
  async preview(
    patientId: string,
    direction: 'next' | 'previous',
    nowMillis: number,
  ) {
    const next = direction === 'next',
      sort = next ? 'asc' : 'desc';
    let slot = this.query(patientId)
      .where('bookingMode', '==', 'TIME_SLOT')
      .where('startAt', next ? '>=' : '<', new Date(nowMillis).toISOString());
    if (next) slot = slot.where('status', 'in', ['HELD', 'CONFIRMED']);
    const time = (
      await this.rows(
        slot
          .orderBy('startAt', sort)
          .orderBy(FieldPath.documentId(), sort)
          .limit(1),
        patientId,
      )
    )[0];
    let token = this.query(patientId).where('bookingMode', '==', 'TOKEN_QUEUE');
    if (next) token = token.where('status', 'in', ['HELD', 'CONFIRMED']);
    const tokenBase = token
      .orderBy('startAt', sort)
      .orderBy(FieldPath.documentId(), sort)
      .select(...columns)
      .limit(50);
    let pageQuery = tokenBase;
    let queued: PatientAppointmentRecord | undefined;
    for (;;) {
      const page = await this.tx.gatedSnapshot(pageQuery, this.gate);
      for (const doc of page.docs) {
        const row = this.parse(doc.id, doc.data(), patientId);
        const tokenQueue = await this.token(row);
        const eligible = next
          ? patientDirectoryUpcoming({ ...row, tokenQueue }, nowMillis)
          : patientDirectoryPrevious({ ...row, tokenQueue }, nowMillis);
        if (eligible) {
          queued = row;
          break;
        }
      }
      if (queued !== undefined || page.docs.length < 50) break;
      const last = page.docs.at(-1);
      if (!last) throw inconsistent();
      pageQuery = tokenBase.startAfter(last);
    }
    const candidates = [time, queued].filter(
      (row): row is PatientAppointmentRecord => row !== undefined,
    );
    candidates.sort(
      (a, b) =>
        (a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id)) *
        (next ? 1 : -1),
    );
    const selected = candidates[0];
    if (!selected) return null;
    return {
      record: selected,
      tokenQueue: await this.token(selected),
      doctor: next ? null : await this.reference('doctors', selected.doctorId),
    };
  }
  private async rows(query: Query, patientId: string) {
    return (
      await this.tx.gatedSnapshot(query.select(...columns), this.gate)
    ).docs.map((doc) => this.parse(doc.id, doc.data(), patientId));
  }
  private parse(id: string, raw: unknown, patientId: string) {
    const row = patientAppointmentRecordSchema.parse(raw);
    if (
      row.id !== id ||
      row.patientId !== patientId ||
      row.clinicId !== this.clinicId
    )
      throw mismatch();
    return row;
  }
  private async serialize(row: PatientAppointmentRecord) {
    const [doctor, service, tokenQueue] = await Promise.all([
      this.reference('doctors', row.doctorId),
      row.serviceId === null
        ? Promise.resolve(null)
        : this.reference('services', row.serviceId),
      this.token(row),
    ]);
    return patientAppointmentSummarySchema.parse({
      ...row,
      doctor,
      service,
      tokenQueue,
    });
  }
  private async reference(kind: 'doctors' | 'services', id: string) {
    const doc = await this.tx.get(
      this.db.doc(`${this.gate.path}/${kind}/${id}`),
    );
    if (!doc.exists) throw inconsistent();
    const row = patientCatalogReferenceSchema.parse(doc.data());
    if (row.id !== id || row.clinicId !== this.clinicId) throw mismatch();
    return { id: row.id, name: row.name };
  }
  /** Shared scoped queue presentation for appointment and patient history readers. */
  async token(
    row: PatientAppointmentRecord,
  ): Promise<PatientAppointmentSummary['tokenQueue']> {
    if (row.tokenQueueEntryId === null) return null;
    if (row.tokenQueueSessionId === null) throw inconsistent();
    const [entryDoc, sessionDoc] = await this.tx.getAll(
      this.db.doc(
        `${this.gate.path}/tokenQueueEntries/${row.tokenQueueEntryId}`,
      ),
      this.db.doc(
        `${this.gate.path}/tokenQueueSessions/${row.tokenQueueSessionId}`,
      ),
    );
    if (!entryDoc?.exists || !sessionDoc?.exists) throw inconsistent();
    const entry = patientQueueEntrySchema.parse(entryDoc.data()),
      session = patientQueueSessionSchema.parse(sessionDoc.data());
    if (
      entry.id !== row.tokenQueueEntryId ||
      entry.appointmentId !== row.id ||
      entry.clinicId !== this.clinicId ||
      entry.queueSessionId !== row.tokenQueueSessionId ||
      session.id !== entry.queueSessionId ||
      session.clinicId !== this.clinicId ||
      session.doctorId !== row.doctorId
    )
      throw mismatch();
    return {
      queueSessionId: session.id,
      tokenNumber: entry.tokenNumber,
      status: entry.status,
      session: {
        startsAt: session.startsAt,
        endsAt: session.endsAt,
        timezone: session.timezone,
        status: session.status,
      },
    };
  }
}
