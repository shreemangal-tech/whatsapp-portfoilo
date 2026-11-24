import { readFile } from 'node:fs/promises';
import { evaluateRetrieval } from './evaluation-metrics.mjs';

// Mirrors only the NFKC + substring portion of the P2 lexical SQL pilot.
// No claim of PostgreSQL FTS, semantic retrieval, or production quality.
export function rankLexical(query, documents) {
  const terms = [
    ...new Set(
      query
        .normalize('NFKC')
        .toLowerCase()
        .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [],
    ),
  ];
  return documents
    .map((d) => ({
      id: d.id,
      score: terms.filter((t) =>
        d.text.normalize('NFKC').toLowerCase().includes(t),
      ).length,
    }))
    .filter((d) => d.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .map((d) => d.id);
}
const data = JSON.parse(
  await readFile(
    new URL('./synthetic-retrieval.json', import.meta.url),
    'utf8',
  ),
);
const rankings = new Map(
  data.queries.map((q) => [q.id, rankLexical(q.query, data.documents)]),
);
console.log(
  JSON.stringify(
    {
      datasetKind: data.kind,
      method: 'NFKC_SUBSTRING_BASELINE_ONLY',
      ...evaluateRetrieval(data.queries, rankings),
    },
    null,
    2,
  ),
);
