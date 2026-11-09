import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { specializationSchema } from '@clinic/contracts';
import { z } from 'zod';

export const specializationImportSchema = z
  .strictObject({
    items: z
      .array(
        specializationSchema
          .extend({
            id: z.string().trim().min(1).max(100),
            name: z.string().trim().min(1).max(160),
            category: z.string().trim().min(1).max(100),
            aliases: z.array(z.string().trim().min(1).max(160)).max(100),
          })
          .strict(),
      )
      .max(500),
  })
  .refine(
    (value) =>
      new Set(value.items.map((item) => item.id)).size === value.items.length,
    {
      message: 'Specialization identifiers must be unique.',
    },
  );

/** Explicit operator configuration, never invoked at application startup. */
export async function replaceSpecializationDirectory(
  db: Firestore,
  raw: unknown,
  operator: string,
) {
  const input = specializationImportSchema.parse(raw);
  const actor = z.string().trim().min(1).max(120).parse(operator);
  if (Buffer.byteLength(JSON.stringify(input)) > 256_000)
    throw new Error('REFERENCE_DIRECTORY_TOO_LARGE');
  await conditionalTransaction(db, async (tx) => {
    const ref = db.doc('referenceData/specializations');
    const previous = await tx.get(ref);
    const at = new Date().toISOString();
    tx.set(ref, { ...input, updatedAt: at });
    tx.create(db.doc(`referenceAuditLogs/${randomUUID()}`), {
      action: 'SPECIALIZATION_DIRECTORY_REPLACED',
      operator: actor,
      before: previous.data() ?? null,
      after: input,
      createdAt: at,
    });
  });
  return input.items.length;
}
