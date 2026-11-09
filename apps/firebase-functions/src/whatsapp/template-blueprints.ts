import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import {
  blueprintDirectorySchema,
  templateBlueprintSchema,
} from './template-records.js';

export const templateBlueprintImportSchema = z
  .strictObject({ items: z.array(templateBlueprintSchema).max(500) })
  .superRefine((input, ctx) => {
    for (const key of ['id', 'code', 'providerIdentity'] as const) {
      const values = input.items.map((item) =>
        key === 'providerIdentity'
          ? JSON.stringify([item.input.name, item.input.languageCode])
          : item[key],
      );
      if (new Set(values).size !== values.length)
        ctx.addIssue({
          code: 'custom',
          message: 'Configured message option identities must be unique.',
          path: ['items'],
        });
    }
  });
/** Explicit operator configuration; never seeded at startup or treated as approval. */
export async function replaceTemplateBlueprintDirectory(
  db: Firestore,
  raw: unknown,
  operator: string,
) {
  const input = templateBlueprintImportSchema.parse(raw);
  if (Buffer.byteLength(JSON.stringify(input)) > 256000)
    throw new Error('TEMPLATE_DIRECTORY_TOO_LARGE');
  const actor = z.string().trim().min(1).max(120).parse(operator);
  return conditionalTransaction(db, async (tx) => {
    const ref = db.doc('referenceData/templateBlueprints'),
      before = await tx.get(ref),
      at = new Date().toISOString();
    const directory = blueprintDirectorySchema.parse({
      ...input,
      revision: randomUUID(),
      updatedAt: at,
    });
    tx.set(ref, directory);
    tx.create(db.doc('referenceAuditLogs/' + randomUUID()), {
      action: 'TEMPLATE_BLUEPRINT_DIRECTORY_REPLACED',
      operator: actor,
      beforeRevision: before.exists
        ? blueprintDirectorySchema.parse(before.data()).revision
        : null,
      afterRevision: directory.revision,
      count: input.items.length,
      createdAt: at,
    });
    return input.items.length;
  });
}
