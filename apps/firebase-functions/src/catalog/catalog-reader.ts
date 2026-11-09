import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import { nativeClinicProfileSchema } from '../clinic/clinic-settings.service.js';
import { BackendError } from '../errors.js';
import {
  nativeDoctorSchema,
  nativeServiceSchema,
  nativeExceptionSchema,
  specializationDirectorySchema,
  type NativeDoctor,
  type NativeService,
} from './catalog-records.js';
import { CatalogView } from './catalog-view.js';
const mismatch = () =>
  new BackendError(
    403,
    'TENANT_MISMATCH',
    'The requested resource does not belong to this clinic.',
  );

/** Caller must authenticate/authorize within the same transaction before loading. */
export async function loadNativeCatalog(
  db: Firestore,
  tx: ConditionalTransaction,
  clinicId: string,
  now: Date,
) {
  const ref = db.doc(`clinics/${clinicId}`);
  const [clinicDoc, directory] = await tx.getAll(
    ref,
    db.doc('referenceData/specializations'),
  );
  const clinic = nativeClinicProfileSchema.parse(clinicDoc?.data());
  if (clinic.id !== clinicId) throw mismatch();
  const revision =
    z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER - 1)
      .parse(clinicDoc?.data()?.catalogRevision ?? 0) + 1;
  const [doctors, services, exceptions] = await Promise.all([
    tx.gatedSnapshot(db.collection(`${ref.path}/doctors`), ref),
    tx.gatedSnapshot(db.collection(`${ref.path}/services`), ref),
    tx.gatedSnapshot(db.collection(`${ref.path}/scheduleExceptions`), ref),
  ]);
  const doctorMap = new Map<string, NativeDoctor>(),
    serviceMap = new Map<string, NativeService>();
  for (const doc of doctors.docs) {
    const row = nativeDoctorSchema.parse(doc.data());
    if (
      row.id !== doc.id ||
      row.clinicId !== clinicId ||
      row.assignmentRevision >= revision
    )
      throw mismatch();
    doctorMap.set(row.id, row);
  }
  for (const doc of services.docs) {
    const row = nativeServiceSchema.parse(doc.data());
    if (
      row.id !== doc.id ||
      row.clinicId !== clinicId ||
      row.assignmentRevision >= revision
    )
      throw mismatch();
    serviceMap.set(row.id, row);
  }
  const exceptionRows = exceptions.docs.map((doc) => {
    const row = nativeExceptionSchema.parse(doc.data());
    if (
      row.id !== doc.id ||
      row.clinicId !== clinicId ||
      !doctorMap.has(row.doctorId)
    )
      throw mismatch();
    return row;
  });
  return {
    revision,
    view: new CatalogView(
      clinic,
      doctorMap,
      serviceMap,
      exceptionRows,
      directory?.exists
        ? specializationDirectorySchema.parse(directory.data()).items
        : [],
      now,
    ),
  };
}
