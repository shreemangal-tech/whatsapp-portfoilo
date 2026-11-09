import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import {
  nativeWhatsAppConnectionSchema,
  whatsAppLookupKey,
  connectionError,
  connectionInconsistent,
} from './connection-records.js';

export class WhatsAppAccountGate {
  constructor(private readonly db: Firestore) {}
  readonly registry = () => this.db.doc('whatsappAccountRegistry/main');
  ref(wabaId: string) {
    return this.db.doc(`whatsappAccounts/${whatsAppLookupKey(wabaId)}`);
  }
  async read(tx: ConditionalTransaction, wabaId: string) {
    const doc = await tx.get(this.ref(wabaId));
    if (!doc.exists) return { wabaId, operationId: null };
    const parsed = z
      .object({ wabaId: z.string(), operationId: z.uuid().nullable() })
      .safeParse(doc.data());
    if (!parsed.success || parsed.data.wabaId !== wabaId)
      throw connectionInconsistent();
    return parsed.data;
  }
  async unlocked(tx: ConditionalTransaction, ...wabaIds: string[]) {
    await tx.get(this.registry());
    for (const id of new Set(wabaIds))
      if ((await this.read(tx, id)).operationId !== null)
        throw connectionError(
          409,
          'WHATSAPP_ACCOUNT_BUSY',
          'A WhatsApp account operation must finish or be reconciled first.',
        );
  }
  async members(tx: ConditionalTransaction, wabaId: string) {
    await tx.get(this.registry());
    const rows = await tx.gatedSnapshot(
      this.db
        .collectionGroup('whatsappConnections')
        .where('wabaId', '==', wabaId)
        .limit(301),
      this.registry(),
    );
    if (rows.size > 300)
      throw connectionError(
        503,
        'WHATSAPP_ACCOUNT_LIMIT',
        'The WhatsApp account requires operator review.',
      );
    return rows.docs
      .map((doc) => {
        const parsed = nativeWhatsAppConnectionSchema.safeParse(doc.data());
        if (
          !parsed.success ||
          doc.ref.path !==
            `clinics/${parsed.data.clinicId}/whatsappConnections/main` ||
          parsed.data.wabaId !== wabaId
        )
          throw connectionInconsistent();
        return parsed.data;
      })
      .filter((row) => row.connectionStatus !== 'DISABLED');
  }
  touch(tx: ConditionalTransaction) {
    tx.set(this.registry(), { revision: randomUUID() });
  }
  hold(tx: ConditionalTransaction, wabaId: string, operationId: string | null) {
    tx.set(this.ref(wabaId), { wabaId, operationId });
  }
}
