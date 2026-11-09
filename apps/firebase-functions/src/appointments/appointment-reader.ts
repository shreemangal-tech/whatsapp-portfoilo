import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { appointmentSchema, type Appointment } from '@clinic/contracts';
import {
  nativePatientSchema,
  patientCatalogReferenceSchema,
} from '../patients/patient-records.js';
import { PatientHistoryReader } from '../patients/patient-history.reader.js';
import {
  nativeAppointmentSchema,
  nativeAppointmentEventSchema,
  appointmentMissing,
  appointmentInconsistent,
  appointmentTenantMismatch,
  type NativeAppointment,
} from './appointment-records.js';

/** Caller authorizes in the same transaction. All field writers maintain clinic gate. */
export class AppointmentReader {
  constructor(
    private readonly db: Firestore,
    private readonly tx: ConditionalTransaction,
    private readonly clinicId: string,
  ) {}
  private get gate() {
    return this.db.doc(`clinics/${this.clinicId}`);
  }
  parse(id: string, raw: unknown) {
    const parsed = nativeAppointmentSchema.safeParse(raw);
    if (!parsed.success) throw appointmentInconsistent();
    const row = parsed.data;
    if (row.id !== id || row.clinicId !== this.clinicId)
      throw appointmentTenantMismatch();
    return row;
  }
  async load(id: string) {
    const doc = await this.tx.get(
      this.db.doc(`${this.gate.path}/appointments/${id}`),
    );
    if (!doc.exists) throw appointmentMissing();
    return this.parse(id, doc.data());
  }
  async serialize(
    row: NativeAppointment,
    pendingTokenQueue?: Appointment['tokenQueue'],
  ) {
    const [patientDoc, doctorDoc, serviceDoc] = await this.tx.getAll(
      this.db.doc(`${this.gate.path}/patients/${row.patientId}`),
      this.db.doc(`${this.gate.path}/doctors/${row.doctorId}`),
      ...(row.serviceId === null
        ? []
        : [this.db.doc(`${this.gate.path}/services/${row.serviceId}`)]),
    );
    if (
      !patientDoc?.exists ||
      !doctorDoc?.exists ||
      (row.serviceId !== null && !serviceDoc?.exists)
    )
      throw appointmentInconsistent();
    const patient = nativePatientSchema.parse(patientDoc.data()),
      doctor = patientCatalogReferenceSchema.parse(doctorDoc.data()),
      service =
        row.serviceId === null
          ? null
          : patientCatalogReferenceSchema.parse(serviceDoc?.data());
    for (const [resource, id] of [
      [patient, row.patientId],
      [doctor, row.doctorId],
      [service, row.serviceId],
    ] as const)
      if (
        resource !== null &&
        (resource.id !== id || resource.clinicId !== this.clinicId)
      )
        throw appointmentTenantMismatch();
    const events = (
      await this.tx.gatedSnapshot(
        this.db
          .collection(`${this.gate.path}/appointmentEvents`)
          .where('appointmentId', '==', row.id)
          .orderBy('createdAt')
          .orderBy(FieldPath.documentId()),
        this.gate,
      )
    ).docs.map((doc) => {
      const event = nativeAppointmentEventSchema.parse(doc.data());
      if (
        event.id !== doc.id ||
        event.clinicId !== this.clinicId ||
        event.appointmentId !== row.id
      )
        throw appointmentTenantMismatch();
      return event;
    });
    const tokenQueue =
      pendingTokenQueue === undefined
        ? await new PatientHistoryReader(this.db, this.tx, this.clinicId).token(
            row,
          )
        : pendingTokenQueue;
    return appointmentSchema.parse({
      ...row,
      patient,
      doctor,
      service,
      events,
      tokenQueue,
    });
  }
}
