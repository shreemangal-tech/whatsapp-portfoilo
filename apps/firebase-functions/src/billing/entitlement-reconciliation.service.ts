import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { entitlementDenial } from '@clinic/contracts';
import { z } from 'zod';
import type { FirebaseEntitlementService } from './entitlement.service.js';

const jobSchema = z.object({
  clinicId: z.uuid(),
  revision: z.uuid(),
  status: z.enum(['PENDING', 'DONE', 'FAILED']),
  processedCount: z.number().int().nonnegative(),
});
export class EntitlementReconciliationService {
  constructor(
    private readonly db: Firestore,
    private readonly entitlements: FirebaseEntitlementService,
  ) {}
  async run(clinicId: string) {
    z.uuid().parse(clinicId);
    await conditionalTransaction(this.db, async (tx) => {
      const ref = this.db.doc(`entitlementReconciliations/${clinicId}`);
      const snapshot = await tx.get(ref);
      const job = jobSchema.safeParse(snapshot.data());
      if (!job.success || job.data.clinicId !== clinicId) {
        if (snapshot.exists)
          tx.update(ref, {
            status: 'FAILED',
            failureCode: 'ENTITLEMENT_JOB_INVALID',
          });
        return;
      }
      if (job.data.status !== 'PENDING') return;
      const entitlement = await this.entitlements.get(tx, clinicId);
      const clinicRef = this.db.doc(`clinics/${clinicId}`);
      const botDenied =
        entitlementDenial(entitlement, ['automation', 'whatsapp']) !== null;
      const reminderDenied =
        entitlementDenial(entitlement, ['reminders', 'whatsapp']) !== null;
      const messages = botDenied
        ? (
            await tx.query(
              this.db
                .collection(`${clinicRef.path}/messages`)
                .where('direction', '==', 'OUTBOUND')
                .where('senderType', '==', 'BOT')
                .where('status', '==', 'QUEUED')
                .where('providerMessageId', '==', null)
                .limit(50),
              clinicRef,
            )
          ).docs
        : [];
      const reminders = reminderDenied
        ? (
            await tx.query(
              this.db
                .collection(`${clinicRef.path}/reminders`)
                .where('status', '==', 'SCHEDULED')
                .limit(50),
              clinicRef,
            )
          ).docs
        : [];
      for (const message of messages)
        tx.update(message.ref, {
          status: 'FAILED',
          failureCode: 'PLAN_FEATURE_NOT_AVAILABLE',
          failureMessage: 'Clinic subscription no longer permits automation.',
        });
      for (const reminder of reminders)
        tx.update(reminder.ref, {
          status: 'CANCELLED',
          lastError: 'PLAN_FEATURE_NOT_AVAILABLE',
        });
      tx.update(clinicRef, { _entitlementFence: randomUUID() });
      tx.update(ref, {
        status:
          messages.length === 50 || reminders.length === 50
            ? 'PENDING'
            : 'DONE',
        processedCount:
          job.data.processedCount + messages.length + reminders.length,
        updatedAt: new Date().toISOString(),
      });
    });
  }
  async drain() {
    for (const doc of (
      await this.db
        .collection('entitlementReconciliations')
        .where('status', '==', 'PENDING')
        .limit(25)
        .get()
    ).docs)
      await this.run(doc.id);
  }
}
