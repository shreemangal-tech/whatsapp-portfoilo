import { createHash } from 'node:crypto';
import { z } from 'zod';

import type { TurnRevision, TurnSpan } from './turn-foundation.js';

const draftSchema = z.strictObject({
  units: z.array(
    z.strictObject({
      id: z.string().min(1).max(128),
      spanIds: z.array(z.string().min(1)).min(1),
      evidenceIds: z.array(z.string().min(1)),
      text: z.string().trim().min(1).max(4096),
    }),
  ),
});
const verificationSchema = z.strictObject({
  units: z.array(
    z.strictObject({
      id: z.string().min(1),
      grounded: z.boolean(),
      complete: z.boolean(),
    }),
  ),
});
export interface ShadowEvidence {
  id: string;
  scope:
    | 'PUBLISHED_BUSINESS'
    | 'CUSTOMER_STATED'
    | 'OWNER_CHAT_SCOPED'
    | 'COMMITTED_ACTION';
  text: string;
}
export interface ShadowInput {
  turnId: string;
  revisions: TurnRevision;
  spans: readonly TurnSpan[];
  evidence: readonly ShadowEvidence[];
  locale: string;
}
export interface ShadowPorts {
  analyze(input: ShadowInput, signal: AbortSignal): Promise<unknown>;
  verify(
    input: ShadowInput,
    draft: unknown,
    signal: AbortSignal,
  ): Promise<unknown>;
}
type DraftUnit = z.infer<typeof draftSchema>['units'][number];
export type FrozenShadowUnit =
  | {
      disposition: 'ANSWER';
      spanIds: string[];
      evidenceIds: string[];
      text: string;
    }
  | { disposition: 'DEFER'; spanIds: string[]; obligationKeys: string[] };
export interface FrozenShadowPlan {
  turnId: string;
  revisions: TurnRevision;
  locale: string;
  units: FrozenShadowUnit[];
  digest: string;
  deliveryAuthorized: false;
}

/** Strict lexical guard, not a substitute for semantic or numeric-role verification. */
export function supportedLiteralTokens(
  text: string,
  evidence: readonly string[],
): boolean {
  const tokens = (value: string) =>
    value
      .normalize('NFKC')
      .match(/https?:\/\/[^\s<>]+|[\p{Sc}]?\p{Nd}+(?:[.,:/-]\p{Nd}+)*/giu) ??
    [];
  const known = new Set(evidence.flatMap(tokens));
  return tokens(text).every((token) => known.has(token));
}

function validCandidates(
  units: readonly DraftUnit[],
  required: ReadonlySet<string>,
  evidence: ReadonlyMap<string, ShadowEvidence>,
): DraftUnit[] {
  const unitIds = new Map<string, number>();
  const spanCounts = new Map<string, number>();
  for (const unit of units) {
    unitIds.set(unit.id, (unitIds.get(unit.id) ?? 0) + 1);
    for (const span of unit.spanIds)
      spanCounts.set(span, (spanCounts.get(span) ?? 0) + 1);
  }
  return units.filter(
    (unit) =>
      unitIds.get(unit.id) === 1 &&
      unit.spanIds.every(
        (span) => required.has(span) && spanCounts.get(span) === 1,
      ) &&
      unit.evidenceIds.length > 0 &&
      unit.evidenceIds.every((id) => evidence.has(id)) &&
      supportedLiteralTokens(
        unit.text,
        unit.evidenceIds.map((id) => evidence.get(id)?.text ?? ''),
      ),
  );
}

/**
 * Read-only evaluation: no DB, actions, provider credentials or send port.
 * Use only explicitly approved, sanitized fixture input. The independent
 * verifier sees the original full input, not just analyzer-selected excerpts.
 * Unsupported/missing units become stable deferral keys. Production must
 * persist corresponding obligations and verify actual composed outbound text.
 */
export async function evaluateShadowPlan(
  input: ShadowInput,
  ports: ShadowPorts,
  signal: AbortSignal,
): Promise<FrozenShadowPlan> {
  const snapshot = structuredClone(input);
  const required = new Set(snapshot.spans.map(({ id }) => id));
  const evidence = new Map(snapshot.evidence.map((item) => [item.id, item]));
  if (
    !required.size ||
    required.size !== snapshot.spans.length ||
    evidence.size !== snapshot.evidence.length
  )
    throw new Error('SHADOW_INPUT_INVALID');
  let accepted: DraftUnit[] = [];
  try {
    signal.throwIfAborted();
    const result = draftSchema.safeParse(
      await ports.analyze(structuredClone(snapshot), signal),
    );
    signal.throwIfAborted();
    if (result.success) {
      const candidates = validCandidates(result.data.units, required, evidence);
      if (candidates.length) {
        // Verify the exact candidate text, retaining full source context.
        const verdict = verificationSchema.safeParse(
          await ports.verify(
            structuredClone(snapshot),
            structuredClone({ units: candidates }),
            signal,
          ),
        );
        signal.throwIfAborted();
        if (verdict.success) {
          const counts = new Map<string, number>();
          for (const unit of verdict.data.units)
            counts.set(unit.id, (counts.get(unit.id) ?? 0) + 1);
          const candidateIds = new Set(candidates.map(({ id }) => id));
          if (verdict.data.units.every(({ id }) => candidateIds.has(id))) {
            const approved = new Set(
              verdict.data.units
                .filter(
                  (unit) =>
                    counts.get(unit.id) === 1 && unit.grounded && unit.complete,
                )
                .map(({ id }) => id),
            );
            accepted = candidates.filter(({ id }) => approved.has(id));
          }
        }
      }
    }
  } catch {
    // Fail closed on provider error, invalid structure or deadline.
    // No unverified draft is returned as a usable answer.
    accepted = [];
  }
  const covered = new Set(accepted.flatMap(({ spanIds }) => spanIds));
  const units: FrozenShadowUnit[] = accepted.map(
    ({ spanIds, evidenceIds, text }) => ({
      disposition: 'ANSWER',
      spanIds,
      evidenceIds,
      text,
    }),
  );
  for (const span of snapshot.spans) {
    if (!covered.has(span.id))
      units.push({
        disposition: 'DEFER',
        spanIds: [span.id],
        obligationKeys: [
          createHash('sha256')
            .update(JSON.stringify([snapshot.turnId, span.id]))
            .digest('hex'),
        ],
      });
  }
  const plan = {
    turnId: snapshot.turnId,
    revisions: snapshot.revisions,
    locale: snapshot.locale,
    units,
    deliveryAuthorized: false as const,
  };
  return {
    ...plan,
    digest: createHash('sha256').update(JSON.stringify(plan)).digest('hex'),
  };
}
