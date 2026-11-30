import { describe, expect, it } from 'vitest';

import {
  buildTurnSpans,
  isTurnRevisionCurrent,
  validateTurnCoverage,
  type TurnRevision,
} from './turn-foundation.js';

const revision: TurnRevision = {
  automationRevision: 1,
  memoryEpoch: 2,
  memoryRevision: 3,
  knowledgeHash: 'knowledge',
  configRevision: 'config',
  workflowRevision: 'workflow',
  entityRevisions: { inquiry: '1' },
  leaseFence: '7',
};
const now = new Date('2026-11-24T10:00:00Z');
const expires = new Date(now.getTime() + 1000);

describe('P1 lossless turn foundation', () => {
  it.each([
    'Price? Timeline?\nऔर कब?',
    'Namaste 🙏🏽!  क्या हाल है? ',
    '我需要帮助。 مرحبا؟',
    'x'.repeat(10000) + '🙂',
    '',
  ])('preserves every UTF-16 span: %s', (text) => {
    const spans = buildTurnSpans([{ id: 'm1', text }], 127);
    expect(spans.map((span) => span.rawText).join('')).toBe(text);
    let offset = 0;
    for (const span of spans) {
      expect(span.startUtf16).toBe(offset);
      expect(span.endUtf16 - span.startUtf16).toBe(span.rawText.length);
      expect(span.rawText).toBe(text.slice(span.startUtf16, span.endUtf16));
      expect(span.rawText.length).toBeLessThanOrEqual(127);
      offset = span.endUtf16;
    }
    expect(offset).toBe(text.length);
  });

  it('keeps stable source IDs and distinguishes identical bubbles', () => {
    const messages = [
      { id: 'm1', text: 'Same?' },
      { id: 'm2', text: 'Same?' },
    ];
    const spans = buildTurnSpans(messages);
    expect(spans).toEqual(buildTurnSpans(messages));
    expect(spans[0]?.id).not.toBe(spans[1]?.id);
    const first = messages[0];
    if (!first) throw new Error('Fixture message missing');
    expect(() => buildTurnSpans([first, first])).toThrow(
      'DUPLICATE_OR_INVALID_MESSAGE_ID',
    );
  });

  it('rejects invalid chunk sizes', () => {
    expect(() => buildTurnSpans([], 1)).toThrow('INVALID_SPAN_LIMIT');
    expect(() => buildTurnSpans([], NaN)).toThrow('INVALID_SPAN_LIMIT');
  });

  it('requires every source span and rejects fabricated references', () => {
    const spans = buildTurnSpans([{ id: 'm', text: 'One? Two?' }]);
    const first = spans[0];
    if (!first) throw new Error('Fixture source span missing');
    expect(
      validateTurnCoverage(
        spans,
        [
          {
            spanIds: [first.id, 'fabricated', first.id],
            disposition: 'ANSWER',
            evidenceIds: ['other-tenant-fact'],
            obligationIds: ['missing-obligation'],
          },
        ],
        new Set(),
        new Set(),
      ),
    ).toEqual(
      expect.arrayContaining([
        'UNKNOWN_SPAN',
        'DUPLICATE_SPAN',
        'UNKNOWN_EVIDENCE',
        'UNKNOWN_OBLIGATION',
        'UNCOVERED_SPAN',
      ]),
    );
  });

  it('permits merged spans only with valid evidence or obligations', () => {
    const spans = buildTurnSpans([{ id: 'm', text: 'One? Two?' }]);
    const spanIds = spans.map((span) => span.id);
    expect(
      validateTurnCoverage(
        spans,
        [
          {
            spanIds,
            disposition: 'ANSWER',
            evidenceIds: ['fact'],
            obligationIds: [],
          },
        ],
        new Set(['fact']),
        new Set(),
      ),
    ).toEqual([]);
    expect(
      validateTurnCoverage(
        spans,
        [{ spanIds, disposition: 'DEFER', evidenceIds: [], obligationIds: [] }],
        new Set(),
        new Set(),
      ),
    ).toContain('OBLIGATION_REQUIRED');
    expect(
      validateTurnCoverage(
        spans,
        [
          {
            spanIds,
            disposition: 'NO_REPLY',
            evidenceIds: [],
            obligationIds: [],
          },
        ],
        new Set(),
        new Set(),
      ),
    ).toContain('NO_REPLY_REQUIRES_POLICY');
  });

  it('does not invalidate a reply when a later admission changes', () => {
    const prior = {
      ...revision,
      entityRevisions: {
        ...revision.entityRevisions,
        pendingAdmissions: 'before',
      },
    };
    expect(isTurnRevisionCurrent(prior, revision, expires, now)).toBe(true);
    expect(
      isTurnRevisionCurrent(
        prior,
        {
          ...prior,
          entityRevisions: {
            ...prior.entityRevisions,
            pendingAdmissions: 'after',
          },
        },
        expires,
        now,
      ),
    ).toBe(true);
  });

  it('fences expired workers, erasure, config changes and objective changes', () => {
    expect(isTurnRevisionCurrent(revision, revision, expires, now)).toBe(true);
    expect(isTurnRevisionCurrent(revision, revision, now, now)).toBe(false);
    for (const changed of [
      { ...revision, automationRevision: 2 },
      { ...revision, memoryEpoch: 3 },
      { ...revision, memoryRevision: 4 },
      { ...revision, knowledgeHash: 'changed' },
      { ...revision, configRevision: 'changed' },
      { ...revision, workflowRevision: 'changed' },
      { ...revision, leaseFence: '8' },
      { ...revision, entityRevisions: { inquiry: '2' } },
      { ...revision, entityRevisions: { inquiry: '1', other: '1' } },
    ]) {
      expect(isTurnRevisionCurrent(revision, changed, expires, now)).toBe(
        false,
      );
    }
  });
});
