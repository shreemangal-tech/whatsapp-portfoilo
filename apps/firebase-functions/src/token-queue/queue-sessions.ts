import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { deriveTokenSessions } from '@clinic/scheduling';
import { loadNativeCatalog } from '../catalog/catalog-reader.js';
import {
  nativeQueueSessionSchema,
  queueWindowId,
  queueMissing,
  queueInvalid,
  queueMismatch,
  type NativeQueueSession,
} from './queue-records.js';

/** Caller authorizes first; returns a read/prepare/apply plan for the same tx. */
export class QueueSessions {
  constructor(
    private readonly db: Firestore,
    private readonly now: () => Date,
  ) {}
  async derive(
    tx: ConditionalTransaction,
    clinicId: string,
    doctorId: string,
    localDate: string,
  ) {
    const { view } = await loadNativeCatalog(this.db, tx, clinicId, this.now());
    const candidate = view.candidate(doctorId);
    if (
      candidate?.isBookable !== true ||
      candidate.bookingMode !== 'TOKEN_QUEUE'
    )
      throw queueMissing();
    try {
      return deriveTokenSessions({ ...candidate, localDate });
    } catch {
      throw queueInvalid();
    }
  }
  async prepare(
    tx: ConditionalTransaction,
    clinicId: string,
    doctorId: string,
    localDate: string,
  ) {
    const derived = await this.derive(tx, clinicId, doctorId, localDate);
    const rows: NativeQueueSession[] = [],
      missing: NativeQueueSession[] = [];
    for (const window of derived) {
      const startsAt = window.startsAt.toISOString(),
        endsAt = window.endsAt.toISOString(),
        id = queueWindowId(clinicId, doctorId, startsAt, endsAt);
      const doc = await tx.get(
        this.db.doc(`clinics/${clinicId}/tokenQueueSessions/${id}`),
      );
      const row = doc.exists
        ? nativeQueueSessionSchema.parse(doc.data())
        : nativeQueueSessionSchema.parse({
            ...window,
            id,
            clinicId,
            startsAt,
            endsAt,
            status: 'OPEN',
            closedAt: null,
            nextTokenNumber: 1,
          });
      if (
        row.id !== id ||
        row.clinicId !== clinicId ||
        row.doctorId !== doctorId ||
        row.startsAt !== startsAt ||
        row.endsAt !== endsAt
      )
        throw queueMismatch();
      rows.push(row);
      if (!doc.exists) missing.push(row);
    }
    return {
      rows,
      apply: () => {
        for (const row of missing)
          tx.create(
            this.db.doc(`clinics/${clinicId}/tokenQueueSessions/${row.id}`),
            row,
          );
        if (missing.length)
          tx.update(this.db.doc(`clinics/${clinicId}`), {
            _queueFence: randomUUID(),
          });
      },
    };
  }
}
