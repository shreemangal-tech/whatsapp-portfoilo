import { createHash } from 'node:crypto';
import type { TurnRevision } from './turn-foundation.js';

export interface RehearsalDecision {
  turnId: string;
  revisions: TurnRevision;
  sourceSpanIds: readonly string[];
  candidates: readonly {
    spanIds: readonly string[];
    evidenceIds: readonly string[];
    text: string;
  }[];
  deadlineAt: string;
}
export interface RehearsalSeal extends RehearsalDecision {
  schemaVersion: 1;
  provenance: 'UNAUTHORIZED_REHEARSAL';
  deliveryAuthorized: false;
  digest: string;
}

function canonical(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string')
    return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value))
    return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    const record = value as Record<string, unknown>;
    return (
      '{' +
      Object.keys(record)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + canonical(record[key]))
        .join(',') +
      '}'
    );
  }
  throw new Error('REHEARSAL_NON_CANONICAL_VALUE');
}

function digest(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

/** A digest detects accidental alteration, not authority or semantic truth. */
export function sealRehearsal(input: RehearsalDecision): RehearsalSeal {
  const snapshot = structuredClone(input);
  const known = new Set(snapshot.sourceSpanIds);
  if (
    !snapshot.turnId ||
    !known.size ||
    known.size !== snapshot.sourceSpanIds.length ||
    !Number.isFinite(Date.parse(snapshot.deadlineAt))
  )
    throw new Error('REHEARSAL_INVALID');
  const seen = new Set<string>();
  for (const candidate of snapshot.candidates) {
    if (
      !candidate.text.trim() ||
      candidate.text.length > 4096 ||
      !candidate.spanIds.length ||
      !candidate.evidenceIds.length
    )
      throw new Error('REHEARSAL_CANDIDATE_INVALID');
    for (const id of candidate.spanIds) {
      if (!known.has(id) || seen.has(id))
        throw new Error('REHEARSAL_SOURCE_INVALID');
      seen.add(id);
    }
  }
  const plan = {
    ...snapshot,
    schemaVersion: 1 as const,
    provenance: 'UNAUTHORIZED_REHEARSAL' as const,
    deliveryAuthorized: false as const,
  };
  return { ...plan, digest: digest(plan) };
}

export function verifyRehearsalSeal(value: unknown): boolean {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
      return false;
    const record = value as Record<string, unknown>;
    if (
      record.schemaVersion !== 1 ||
      record.deliveryAuthorized !== false ||
      record.provenance !== 'UNAUTHORIZED_REHEARSAL'
    )
      return false;
    const { digest: stored, ...plan } = record;
    return digest(plan) === stored;
  } catch {
    return false;
  }
}

/** A shadow or rehearsal marker is never sufficient for customer delivery. */
export function hasUnsendablePlanMarker(payload: unknown): boolean {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload))
    return false;
  const record = payload as Record<string, unknown>;
  return (
    Object.hasOwn(record, 'portfolioRehearsalPlan') ||
    record.deliveryAuthorized === false ||
    record.provenance === 'UNAUTHORIZED_REHEARSAL'
  );
}
