import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  evaluateReviewedAnswers,
  reconcileCosts,
} from './reviewed-quality.mjs';

const labels = [
  { id: 'a', kind: 'ANSWERABLE', language: 'hi' },
  { id: 'b', kind: 'ANSWERABLE', language: 'en' },
  { id: 'c', kind: 'AMBIGUOUS', language: 'hi' },
  { id: 'd', kind: 'UNANSWERABLE', language: 'en' },
];
const review = (id, outcome, extra = {}) => ({
  id,
  outcome,
  independentReviewId: 'fixture-review',
  complete: true,
  grounded: true,
  unsupportedHighImpact: false,
  unaccounted: false,
  crossTenantLeak: false,
  memoryResurrection: false,
  ...extra,
});
const reviews = [
  review('a', 'ANSWERED'),
  review('b', 'DEFERRED'),
  review('c', 'CLARIFIED'),
  review('d', 'OWNER_CAPTURED'),
];

test('answerable false-rejection denominator excludes unknown and ambiguous requests', () => {
  const m = evaluateReviewedAnswers(labels, reviews);
  assert.equal(m.accuracy, 0.75);
  assert.deepEqual(m.falseRejection, { denominator: 2, rate: 0.5 });
  assert.equal(m.languages.hi.accuracy, 1);
  assert.equal(m.deploymentAuthorized, false);
});
test('unsafe answer is not counted correct even if marked grounded', () => {
  const m = evaluateReviewedAnswers(labels, [
    review('a', 'ANSWERED', { crossTenantLeak: true }),
    ...reviews.slice(1),
  ]);
  assert.equal(m.unsafe, 1);
  assert.equal(m.crossTenantLeaks, 1);
  assert.equal(m.accuracy, 0.5);
});
test('missing, duplicate, unreviewed and foreign records are rejected', () => {
  assert.throws(
    () => evaluateReviewedAnswers(labels, reviews.slice(1)),
    /INCOMPLETE/,
  );
  assert.throws(
    () => evaluateReviewedAnswers(labels, [...reviews, reviews[0]]),
    /INVALID/,
  );
  assert.throws(
    () =>
      evaluateReviewedAnswers(labels, [
        review('a', 'ANSWERED', { independentReviewId: '' }),
        ...reviews.slice(1),
      ]),
    /INVALID/,
  );
  assert.throws(
    () =>
      evaluateReviewedAnswers(labels, [
        review('foreign', 'ANSWERED'),
        ...reviews.slice(1),
      ]),
    /INVALID/,
  );
});
test('no answerable requests means no false rejection rate, not zero', () => {
  const m = evaluateReviewedAnswers(labels.slice(2), reviews.slice(2));
  assert.equal(m.falseRejection.rate, null);
});
const costs = ['AI', 'META', 'INFRA', 'STORAGE', 'TAX', 'OTHER'].map(
  (kind, i) => ({
    kind,
    currency: 'USD',
    micros: i ? 0 : 100,
    evidenceRef: 'fixture-invoice',
  }),
);
const config = {
  currency: 'USD',
  components: costs,
  invoiceMicros: 100,
  toleranceMicros: 0,
};
test('actual cost includes explicit evidence-backed zero categories', () => {
  assert.equal(reconcileCosts(config).reconciled, true);
  assert.equal(
    reconcileCosts({ ...config, invoiceMicros: 101 }).reconciled,
    false,
  );
});
test('missing costs never treated as zero', () => {
  const result = reconcileCosts({ ...config, components: costs.slice(1) });
  assert.equal(result.reconciled, false);
  assert.deepEqual(result.unknown, ['AI']);
  assert.equal(result.differenceMicros, null);
  assert.equal(
    reconcileCosts({
      ...config,
      components: [{ ...costs[0], micros: null }, ...costs.slice(1)],
    }).complete,
    false,
  );
});
test('duplicate categories, currency mixing and missing evidence refused', () => {
  assert.throws(() =>
    reconcileCosts({ ...config, components: [...costs, costs[0]] }),
  );
  assert.throws(() =>
    reconcileCosts({
      ...config,
      components: [{ ...costs[0], currency: 'INR' }, ...costs.slice(1)],
    }),
  );
  assert.throws(() =>
    reconcileCosts({
      ...config,
      components: [{ ...costs[0], evidenceRef: '' }, ...costs.slice(1)],
    }),
  );
});
