import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  journalActionStage,
  actionJournalSchema,
  isPendingBookingPlan,
} from './turn-action-journal.js';
import type { Analysis } from './analysis-contract.js';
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
  const pendingFixture = () => {
    const f = fixture();
    const book: Analysis['segments'][number] = {
      id: 'book',
      spanIds: [f.span.id],
      topic: 'Book offered time',
      kind: 'ACTION',
      evidenceRefs: ['business-profile'],
      action: {
        capability: 'CONFIRM_BOOKING',
        input: {
          slotRef: 'scoped-visible-slot',
          confirmationSpanId: f.span.id,
        },
      },
    };
    const original = applyActionAuthorization(
      { accepted: [...f.analysis.accepted, book], unresolvedSpanIds: [] },
      {
        decisions: [
          { segmentId: 'record', authorized: true },
          { segmentId: book.id, authorized: true },
        ],
      },
      f.scope,
      f.lease,
    );
    const journal = journalActionStage(
      null,
      f.scope,
      f.lease,
      original,
      f.context,
      f.context,
      'memory',
      f.results,
    );
    const lease = { ...f.lease, workerId: 'new-worker', fence: 2n };
    const context = {
      ...f.context,
      revisions: { ...f.context.revisions, leaseFence: '2' },
    };
    const authorize = (segments = [book]) =>
      applyActionAuthorization(
        { accepted: segments, unresolvedSpanIds: [] },
        {
          decisions: segments.map(({ id }) => ({
            segmentId: id,
            authorized: true,
          })),
        },
        f.scope,
        lease,
      );
    const pending = authorize();
    const append = (plan = pending, prior = journal) =>
      journalActionStage(
        { actionJournal: prior },
        f.scope,
        lease,
        plan,
        context,
        context,
        'booking',
        [
          {
            evidenceId: 'booked-result',
            segmentId: book.id,
            turnId: lease.turnId,
            capability: 'CONFIRM_BOOKING',
          },
        ],
      );
    return {
      ...f,
      original,
      journal,
      freshLease: lease,
      freshContext: context,
      pending,
      append,
      book,
      authorize,
    };
  };
  it('appends only a freshly authorized uncommitted booking stage while preserving the full original ledger', () => {
    const f = pendingFixture();
    expect(isPendingBookingPlan(f.journal, f.pending, f.freshContext)).toBe(
      true,
    );
    const journal = f.append();
    expect(journal.planDigest).toBe(f.journal.planDigest);
    expect(journal.accepted).toEqual(f.journal.accepted);
    expect(journal.stages.memory).toEqual(f.journal.stages.memory);
    expect(journal.stages.booking?.fence).toBe('2');
    expect(JSON.stringify(journal)).not.toContain('Orchid');
    expect(() => f.append(structuredClone(f.pending))).toThrow(
      'TURN_ACTION_AUTHORIZATION_REQUIRED',
    );
    expect(() => f.append(f.original)).toThrow(
      'TURN_ACTION_AUTHORIZATION_REQUIRED',
    );
  });
  it.each([
    'arguments',
    'missing-arguments',
    'duplicate-arguments',
    'kind',
    'evidence',
    'source',
    'epoch',
    'committed',
  ] as const)('rejects altered pending-stage %s', (mode) => {
    const f = pendingFixture();
    const prior = structuredClone(f.journal);
    const plan = f.authorize(
      mode === 'arguments'
        ? [
            {
              ...f.book,
              action: {
                capability: 'CONFIRM_BOOKING',
                input: {
                  slotRef: 'another-slot',
                  confirmationSpanId: f.span.id,
                },
              },
            },
          ]
        : [f.book],
    );
    if (mode === 'missing-arguments') delete prior.bookingRequests;
    if (mode === 'duplicate-arguments')
      prior.bookingRequests?.push(...prior.bookingRequests);
    const binding = prior.accepted.find(({ id }) => id === f.book.id);
    if (!binding) throw new Error('Expected booking binding');
    if (mode === 'kind') binding.kind = 'OTHER';
    if (mode === 'evidence') binding.evidenceRefs = ['foreign'];
    if (mode === 'source') prior.sourceSpans = [];
    if (mode === 'epoch' && prior.stages.memory)
      prior.stages.memory.memoryEpoch++;
    if (mode === 'committed' && prior.stages.memory)
      prior.stages.booking = prior.stages.memory;
    expect(() => f.append(plan, prior)).toThrow();
  });
  it('does not persist memory values as executable booking arguments', () => {
    const f = pendingFixture();
    expect(
      actionJournalSchema.safeParse({
        ...f.journal,
        bookingRequests: [
          { segmentId: 'record', action: f.original.accepted[0]?.action },
        ],
      }).success,
    ).toBe(false);
  });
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
