import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { journalActionStage } from './turn-action-journal.js';
import { applyActionAuthorization } from './turn-action-authorization.js';
import { buildTurnSpans } from './turn-foundation.js';
import type { TurnRevision } from './turn-foundation.js';

function fixture() {
  const scope = {
    clinicId: randomUUID(),
    contactId: randomUUID(),
    conversationId: randomUUID(),
  };
  const lease = {
    turnId: randomUUID(),
    workerId: 'journal-worker',
    fence: 1n,
    expiresAt: new Date(Date.now() + 60_000),
  };
  const inbound = buildTurnSpans([
    { id: randomUUID(), text: 'Remember Orchid' },
  ]);
  const span = inbound[0];
  if (!span) throw new Error('Expected source span');
  const revisions: TurnRevision = {
    automationRevision: 0,
    memoryEpoch: 0,
    memoryRevision: 0,
    knowledgeHash: 'k',
    configRevision: 'c',
    workflowRevision: 'w',
    entityRevisions: {},
    leaseFence: '1',
  };
  const context = { turnId: lease.turnId, inbound, revisions };
  const analysis = applyActionAuthorization(
    {
      accepted: [
        {
          id: 'record',
          spanIds: [span.id],
          topic: 'Customer company Orchid',
          kind: 'ACTION',
          evidenceRefs: ['business-profile'],
          action: {
            capability: 'RECORD_MEMORY',
            input: {
              field: 'businessName',
              sourceSpanId: span.id,
              messageId: span.messageId,
              startUtf16: 9,
              endUtf16: 15,
              quote: 'Orchid',
            },
          },
        },
      ],
      unresolvedSpanIds: [],
    },
    { decisions: [{ segmentId: 'record', authorized: true }] },
    scope,
    lease,
  );
  const results = [
    {
      evidenceId: 'actual-result',
      segmentId: 'record',
      turnId: lease.turnId,
      capability: 'RECORD_MEMORY',
    },
  ];
  const append = (prior: unknown = null) =>
    journalActionStage(
      prior,
      scope,
      lease,
      analysis,
      context,
      context,
      'memory',
      results,
    );
  return { scope, lease, context, analysis, results, append, span };
}

describe('transactional action journal bindings', () => {
  it('does not mark missing results or the wrong executor stage committed', () => {
    const f = fixture();
    expect(() =>
      journalActionStage(
        null,
        f.scope,
        f.lease,
        f.analysis,
        f.context,
        f.context,
        'memory',
        [],
      ),
    ).toThrow('TURN_JOURNAL_RESULTS_INCOMPLETE');
    expect(() =>
      journalActionStage(
        null,
        f.scope,
        f.lease,
        f.analysis,
        f.context,
        f.context,
        'booking',
        f.results,
      ),
    ).toThrow('TURN_JOURNAL_RESULT_MISMATCH');
  });
  it('binds authorized sources and actual result IDs without duplicating raw customer values', () => {
    const f = fixture();
    const journal = f.append();
    expect(journal.accepted).toEqual([
      expect.objectContaining({
        id: 'record',
        capability: 'RECORD_MEMORY',
        spanIds: [f.span.id],
      }),
    ]);
    expect(journal.stages.memory?.resultEvidenceIds).toEqual(['actual-result']);
    expect(JSON.stringify(journal)).not.toContain('Orchid');
  });
  it('rejects raw or cloned mutation plans without the process-local authorization receipt', () => {
    const f = fixture();
    expect(() =>
      journalActionStage(
        null,
        f.scope,
        f.lease,
        structuredClone(f.analysis),
        f.context,
        f.context,
        'memory',
        f.results,
      ),
    ).toThrow('TURN_ACTION_AUTHORIZATION_REQUIRED');
  });
  it('rejects duplicate committed stages', () => {
    const f = fixture();
    expect(() => f.append({ actionJournal: f.append() })).toThrow(
      'TURN_ACTION_RECOVERY_REQUIRED',
    );
  });
  it.each(['scope', 'source', 'plan'] as const)(
    'rejects a mismatched stored %s binding',
    (field) => {
      const f = fixture();
      const journal = f.append();
      if (field === 'scope') journal.scope.contactId = randomUUID();
      else if (field === 'source') journal.sourceDigest = '0'.repeat(64);
      else journal.planDigest = '0'.repeat(64);
      expect(() => f.append({ actionJournal: journal })).toThrow(
        'TURN_JOURNAL_PLAN_CHANGED',
      );
    },
  );
  it('rejects changed source or lease fence during execution', () => {
    const f = fixture();
    expect(() =>
      journalActionStage(
        null,
        f.scope,
        f.lease,
        f.analysis,
        f.context,
        { ...f.context, inbound: [] },
        'memory',
        f.results,
      ),
    ).toThrow('TURN_JOURNAL_SOURCE_CHANGED');
    expect(() =>
      journalActionStage(
        null,
        f.scope,
        f.lease,
        f.analysis,
        f.context,
        {
          ...f.context,
          revisions: { ...f.context.revisions, leaseFence: '2' },
        },
        'memory',
        f.results,
      ),
    ).toThrow('TURN_JOURNAL_SCOPE_MISMATCH');
  });
  it.each(['turn', 'segment', 'capability', 'duplicate'])(
    'rejects mismatched actual result %s',
    (field) => {
      const f = fixture();
      const results = structuredClone(f.results);
      const first = results[0];
      if (!first) throw new Error('Expected result');
      if (field === 'turn') first.turnId = randomUUID();
      else if (field === 'segment') first.segmentId = 'unknown';
      else if (field === 'capability') first.capability = 'CONFIRM_BOOKING';
      else results.push(first);
      expect(() =>
        journalActionStage(
          null,
          f.scope,
          f.lease,
          f.analysis,
          f.context,
          f.context,
          'memory',
          results,
        ),
      ).toThrow('TURN_JOURNAL_RESULT_MISMATCH');
    },
  );
});
