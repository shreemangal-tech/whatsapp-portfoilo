import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { BusinessFact } from './portfolio-openrouter.service.js';

const intentSchema = z.strictObject({
  id: z.string().min(1).max(80),
  sourceFactId: z.number().int().positive(),
  name: z.string().trim().min(2).max(80),
  meaning: z.string().trim().min(8).max(220),
});
const catalogSchema = z.strictObject({
  version: z.literal(1),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  intents: z.array(intentSchema).max(600),
});
export type PublishedIntent = z.infer<typeof intentSchema>;
export type PublishedIntentCatalog = z.infer<typeof catalogSchema>;

/** Hash exactly the currently published, tenant-scoped facts, never customer chat. */
export function publishedKnowledgeHash(facts: readonly BusinessFact[]): string {
  return createHash('sha256').update(JSON.stringify(facts)).digest('hex');
}

/** Reject old or forged metadata. Intent labels never replace the source facts. */
export function validPublishedIntentCatalog(
  raw: unknown,
  facts: readonly BusinessFact[],
): PublishedIntentCatalog | null {
  const parsed = catalogSchema.safeParse(raw);
  if (
    !parsed.success ||
    parsed.data.sourceHash !== publishedKnowledgeHash(facts)
  )
    return null;
  const ids = new Set<string>();
  const counts = new Map<number, number>();
  for (const intent of parsed.data.intents) {
    const count = counts.get(intent.sourceFactId) ?? 0;
    if (intent.sourceFactId > facts.length || ids.has(intent.id) || count >= 3)
      return null;
    ids.add(intent.id);
    counts.set(intent.sourceFactId, count + 1);
  }
  return counts.size === facts.length ? parsed.data : null;
}
