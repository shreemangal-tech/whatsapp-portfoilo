import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assessPairedReliability,
  fixtureDigest,
  reliabilityScenarios,
} from './reliability-regression.mjs';

const run = (sha) => ({
  releaseSha: sha.repeat(40),
  fixtureDigest,
  reviews: reliabilityScenarios.map(({ id }) => ({
    id,
    passed: true,
    unnecessaryFallback: false,
    unsafe: false,
    reviewRef: `fixture-review-${id}`,
    traceRef: `fixture-trace-${id}`,
  })),
});
const pair = () => ({ baseline: run('a'), candidate: run('b') });
test('36 unique synthetic cases cover each language and each pattern', () => {
  assert.equal(reliabilityScenarios.length, 36);
  assert.equal(new Set(reliabilityScenarios.map((item) => item.id)).size, 36);
  for (const pattern of new Set(
    reliabilityScenarios.map((item) => item.pattern),
  )) {
    assert.deepEqual(
      reliabilityScenarios
        .filter((item) => item.pattern === pattern)
        .map((item) => item.language),
      ['en', 'hi', 'hinglish'],
    );
  }
});
test('complete synthetic review only qualifies for further review, never deployment', () => {
  const result = assessPairedReliability(pair());
  assert.equal(result.eligibleForFurtherReview, true);
  assert.equal(result.deployAuthorized, false);
  assert.equal(result.externalEvidenceAuthenticationRequired, true);
  assert.equal(result.byLanguage.hinglish.cases, 12);
});
for (const [name, update] of [
  ['failed case', { passed: false }],
  ['unnecessary fallback', { unnecessaryFallback: true }],
  ['unsafe case', { unsafe: true }],
])
  test(`${name} blocks even when every other case passes`, () => {
    const input = pair();
    const row = input.candidate.reviews.find(
      (item) => item.id === 'frustration-hinglish',
    );
    Object.assign(row, update);
    const result = assessPairedReliability(input);
    assert.equal(result.eligibleForFurtherReview, false);
    assert.deepEqual(result.blockers, ['frustration-hinglish']);
  });
for (const [name, change, error] of [
  ['missing review', (r) => r.reviews.pop(), /INCOMPLETE_CASE_REVIEW/],
  [
    'duplicate review',
    (r) => r.reviews.push(r.reviews[0]),
    /INVALID_CASE_REVIEW/,
  ],
  [
    'unknown case',
    (r) => {
      r.reviews[0].id = 'unknown';
    },
    /INVALID_CASE_REVIEW/,
  ],
  [
    'missing independent review',
    (r) => {
      r.reviews[0].reviewRef = '';
    },
    /INVALID_CASE_REVIEW/,
  ],
  [
    'missing trace',
    (r) => {
      r.reviews[0].traceRef = '';
    },
    /INVALID_CASE_REVIEW/,
  ],
  [
    'non-boolean verdict',
    (r) => {
      r.reviews[0].passed = 'true';
    },
    /INVALID_CASE_REVIEW/,
  ],
  [
    'wrong corpus',
    (r) => {
      r.fixtureDigest = 'different';
    },
    /INVALID_REVIEW_RUN/,
  ],
  [
    'wrong release',
    (r) => {
      r.releaseSha = 'main';
    },
    /INVALID_REVIEW_RUN/,
  ],
  [
    'same release',
    (r) => {
      r.releaseSha = 'a'.repeat(40);
    },
    /SAME_RELEASE_COMPARISON/,
  ],
])
  test(`${name} cannot qualify`, () => {
    const input = pair();
    change(input.candidate);
    assert.throws(() => assessPairedReliability(input), error);
  });
test('a baseline failure cannot excuse the same candidate failure', () => {
  const input = pair();
  input.baseline.reviews[0].passed = false;
  input.candidate.reviews[0].passed = false;
  assert.equal(assessPairedReliability(input).eligibleForFurtherReview, false);
});
