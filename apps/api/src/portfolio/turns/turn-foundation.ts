import { createHash } from 'node:crypto';

/** Experimental P1 contracts; no production routing or send authorization. */
export interface TurnMessage {
  id: string;
  text: string;
}
export interface TurnSpan {
  id: string;
  messageId: string;
  startUtf16: number;
  endUtf16: number;
  rawText: string;
}
export type Disposition =
  | 'ANSWER'
  | 'ACTION_RESULT'
  | 'CLARIFY'
  | 'OWNER_CAPTURE'
  | 'DEFER'
  | 'NO_REPLY';

export interface CoverageUnit {
  spanIds: readonly string[];
  disposition: Disposition;
  evidenceIds: readonly string[];
  obligationIds: readonly string[];
}
export interface TurnRevision {
  automationRevision: number;
  memoryEpoch: number;
  memoryRevision: number;
  knowledgeHash: string;
  configRevision: string;
  workflowRevision: string;
  entityRevisions: Readonly<Record<string, string>>;
  leaseFence: string;
}

/**
 * Lossless candidate spans. Punctuation is a boundary hint, not an intent
 * classifier. A model may merge spans but may not omit or invent them.
 * Preserve whitespace, surrogate pairs and the complete original input.
 */
export function buildTurnSpans(
  messages: readonly TurnMessage[],
  maxSpanUtf16 = 512,
): TurnSpan[] {
  if (!Number.isSafeInteger(maxSpanUtf16) || maxSpanUtf16 < 2)
    throw new Error('INVALID_SPAN_LIMIT');
  const seen = new Set<string>();
  const spans: TurnSpan[] = [];
  for (const message of messages) {
    if (!message.id || seen.has(message.id))
      throw new Error('DUPLICATE_OR_INVALID_MESSAGE_ID');
    seen.add(message.id);
    let start = 0;
    let cursor = 0;
    const flush = () => {
      if (cursor === start) return;
      const rawText = message.text.slice(start, cursor);
      const id = createHash('sha256')
        .update(JSON.stringify([message.id, start, cursor, rawText]))
        .digest('hex');
      spans.push({
        id,
        messageId: message.id,
        startUtf16: start,
        endUtf16: cursor,
        rawText,
      });
      start = cursor;
    };
    for (const character of message.text) {
      if (cursor - start + character.length > maxSpanUtf16) flush();
      cursor += character.length;
      if (/[!?।\n;]/u.test(character)) flush();
    }
    flush();
    // Even an empty text message must be explicitly accounted for.
    if (!message.text.length) {
      spans.push({
        id: createHash('sha256')
          .update(JSON.stringify([message.id, 0, 0, '']))
          .digest('hex'),
        messageId: message.id,
        startUtf16: 0,
        endUtf16: 0,
        rawText: '',
      });
    }
  }
  return spans;
}

/** Structural coverage only. Independent semantic verification is required. */
export function validateTurnCoverage(
  spans: readonly TurnSpan[],
  units: readonly CoverageUnit[],
  knownEvidenceIds: ReadonlySet<string>,
  knownObligationIds: ReadonlySet<string>,
): string[] {
  const issues: string[] = [];
  const required = new Set(spans.map((span) => span.id));
  if (!required.size || required.size !== spans.length)
    issues.push('INVALID_SOURCE_SPANS');
  const seen = new Set<string>();
  for (const unit of units) {
    if (!unit.spanIds.length) issues.push('EMPTY_COVERAGE_UNIT');
    for (const id of unit.spanIds) {
      if (!required.has(id)) issues.push('UNKNOWN_SPAN');
      if (seen.has(id)) issues.push('DUPLICATE_SPAN');
      seen.add(id);
    }
    if (unit.evidenceIds.some((id) => !knownEvidenceIds.has(id)))
      issues.push('UNKNOWN_EVIDENCE');
    if (unit.obligationIds.some((id) => !knownObligationIds.has(id)))
      issues.push('UNKNOWN_OBLIGATION');
    switch (unit.disposition) {
      case 'ANSWER':
      case 'ACTION_RESULT':
        if (!unit.evidenceIds.length) issues.push('EVIDENCE_REQUIRED');
        break;
      case 'CLARIFY':
      case 'OWNER_CAPTURE':
      case 'DEFER':
        if (!unit.obligationIds.length) issues.push('OBLIGATION_REQUIRED');
        break;
      case 'NO_REPLY':
        // No-reply authorization belongs to a separate server policy.
        issues.push('NO_REPLY_REQUIRES_POLICY');
        break;
      default:
        issues.push('INVALID_DISPOSITION');
    }
  }
  if (spans.some((span) => !seen.has(span.id))) issues.push('UNCOVERED_SPAN');
  return [...new Set(issues)];
}

/** Must be checked under a database lock before committing any mutation. */
export function isTurnRevisionCurrent(
  observed: TurnRevision,
  current: TurnRevision,
  leaseExpiresAt: Date,
  now: Date,
): boolean {
  if (!(leaseExpiresAt.getTime() > now.getTime())) return false;
  return areTurnRevisionsEqual(observed, current);
}

/** Revision equality is separate from generation lease validity. */
export function areTurnRevisionsEqual(
  observed: TurnRevision,
  current: TurnRevision,
): boolean {
  if (
    observed.automationRevision !== current.automationRevision ||
    observed.memoryEpoch !== current.memoryEpoch ||
    observed.memoryRevision !== current.memoryRevision ||
    observed.knowledgeHash !== current.knowledgeHash ||
    observed.configRevision !== current.configRevision ||
    observed.workflowRevision !== current.workflowRevision ||
    observed.leaseFence !== current.leaseFence
  )
    return false;
  // Ignore the retired non-authoritative admission hash, including in
  // frozen plans committed before this deployment.
  const keys = Object.keys(observed.entityRevisions).filter(
    (id) => id !== 'pendingAdmissions',
  );
  return (
    keys.length ===
      Object.keys(current.entityRevisions).filter(
        (id) => id !== 'pendingAdmissions',
      ).length &&
    keys.every(
      (id) =>
        Object.hasOwn(current.entityRevisions, id) &&
        observed.entityRevisions[id] === current.entityRevisions[id],
    )
  );
}
