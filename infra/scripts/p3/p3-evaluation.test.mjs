import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  evaluateRetrieval,
  percentile,
  summarizeTurns,
} from './evaluation-metrics.mjs';
import { assessPromotion } from './promotion-gate.mjs';
import { benchmarkModels, validateRankedIds } from './model-benchmark.mjs';
import { packContext, assessStaticPrefixCache } from './context-budget.mjs';

const q = {
  id: 'q',
  language: 'hi',
  queryType: 'recall',
  query: 'fixture',
  relevantIds: ['a', 'b'],
};
test('recall includes all labels', () =>
  assert.equal(evaluateRetrieval([q], new Map([['q', ['a']]])).recall, 0.5));
test('missing or duplicate rankings fail', () => {
  assert.throws(() => evaluateRetrieval([q], new Map()));
  assert.throws(() => evaluateRetrieval([q], new Map([['q', ['a', 'a']]])));
});
test('nearest-rank percentile and empty samples', () => {
  assert.equal(percentile([1, 2, 3, 4, 100], 0.95), 100);
  assert.equal(percentile([], 0.95), null);
  assert.throws(() => percentile([-1], 0.95));
});
const row = {
  id: 'one',
  expectedReply: true,
  outcome: 'DELIVERED',
  path: 'GROUNDED',
  unaccounted: 0,
  unsupportedHighImpact: 0,
  crossTenantLeaks: 0,
  overlaps: 0,
  resurrectedMemory: 0,
  resolvedRequests: 1,
  ackMs: 20,
  acceptanceMs: 300,
  inclusiveAcceptanceMs: 500,
  reportedCostMicros: 10,
};
test('missing cost and failures remain in denominator', () => {
  const m = summarizeTurns([
    row,
    {
      ...row,
      id: 'two',
      outcome: 'UNKNOWN',
      acceptanceMs: null,
      inclusiveAcceptanceMs: null,
      reportedCostMicros: null,
      resolvedRequests: 0,
    },
  ]);
  assert.equal(m.silenceRate, 0.5);
  assert.equal(m.eligibleGrounded, 2);
  assert.equal(m.acceptedGrounded, 1);
  assert.equal(m.completeCost, false);
  assert.equal(m.costPerResolvedRequestMicros, null);
});
test('duplicate logical turns rejected', () =>
  assert.throws(() => summarizeTurns([row, row])));
const policy = {
  minQueries: 200,
  minTurns: 200,
  minPathSamples: 10,
  minRecall: 0.85,
  maxSilence: 0.002,
  maxFalseRejection: 0.05,
  ackP95Ms: 150,
  fastP95Ms: 1500,
  groundedP95Ms: 7000,
};
const e = {
  p0: true,
  p1: true,
  p2: true,
  fullCi: true,
  dbRedis: true,
  providerVerified: true,
  privacyApproved: true,
  rollbackRehearsed: true,
  datasetKind: 'ANONYMIZED_LABELED',
  retrieval: { queries: 200, k: 10, recall: 0.9 },
  metrics: {
    turns: 200,
    expected: 200,
    silenceRate: 0,
    unaccounted: 0,
    unsupportedHighImpact: 0,
    crossTenantLeaks: 0,
    overlaps: 0,
    resurrectedMemory: 0,
    ack: { samples: 200, p95: 100 },
    eligibleFast: 100,
    acceptedFast: 100,
    fast: { p95: 1000 },
    eligibleGrounded: 100,
    acceptedGrounded: 100,
    grounded: { p95: 5000 },
    completeCost: true,
  },
  falseRejection: { denominator: 200, rate: 0.01 },
  invoiceReconciled: true,
  realModelQualityReviewed: true,
  deliveryTraceReviewed: true,
  chaos: {
    redisRestart: 'PASS',
    workerKill: 'PASS',
    dbDisconnect: 'PASS',
    metaAmbiguous: 'PASS',
    llmOutage: 'PASS',
  },
  currentPercent: 0,
};
test('gate advice never authorizes deployment', () => {
  const g = assessPromotion(e, policy);
  assert.equal(g.eligible, true);
  assert.equal(g.nextPercent, 10);
  assert.equal(g.deployAuthorized, false);
  assert.equal(
    assessPromotion({ ...e, currentPercent: 10 }, policy).nextPercent,
    50,
  );
  assert.equal(
    assessPromotion({ ...e, currentPercent: 50 }, policy).nextPercent,
    100,
  );
});
test('prior phase, synthetic data and outage gates cannot be skipped', () => {
  for (const change of [
    { p1: false },
    { datasetKind: 'SYNTHETIC_LABELED' },
    { chaos: {} },
    { currentPercent: 'toString' },
    { realModelQualityReviewed: false },
  ])
    assert.equal(assessPromotion({ ...e, ...change }, policy).eligible, false);
});
test('invalid or relaxed thresholds cannot bypass roadmap', () => {
  assert.equal(
    assessPromotion(e, { ...policy, minRecall: 0.5 }).eligible,
    false,
  );
  assert.equal(
    assessPromotion(e, { ...policy, groundedP95Ms: 8000 }).eligible,
    false,
  );
  assert.equal(
    assessPromotion(
      { ...e, metrics: { ...e.metrics, silenceRate: -1 } },
      policy,
    ).eligible,
    false,
  );
});
test('budget preserves mandatory and reports omitted blocks', () => {
  const mandatory = [{ id: 'required', text: 'current request' }],
    optional = [
      { id: 'huge', text: 'x'.repeat(1000) },
      { id: 'small', text: 'fact' },
    ];
  const countTokens = (s) => s.length;
  assert.equal(
    packContext({ mandatory, optional, budgetTokens: 5, countTokens }).status,
    'REQUIRES_CHUNKING',
  );
  const p = packContext({
    mandatory,
    optional,
    budgetTokens: 100,
    countTokens,
  });
  assert.deepEqual(
    p.selected.map((b) => b.id),
    ['required', 'small'],
  );
  assert.deepEqual(p.omitted, ['huge']);
});
test('cache requires private-data exclusion and measured benefits', () => {
  assert.equal(assessStaticPrefixCache({}).eligible, false);
  const evidence = {
    privacyApproved: true,
    providerVerified: true,
    staticTenantApproved: true,
    containsCustomerData: false,
    isolatedTenantKey: true,
    revisionInvalidationVerified: true,
    samples: 200,
    baselineCost: 10,
    cachedCost: 5,
    baselineP95: 100,
    cachedP95: 90,
    qualityNonInferior: true,
  };
  assert.equal(assessStaticPrefixCache(evidence).eligible, true);
  assert.equal(
    assessStaticPrefixCache({ ...evidence, containsCustomerData: true })
      .eligible,
    false,
  );
  assert.equal(
    assessStaticPrefixCache({ ...evidence, cachedCost: 11 }).eligible,
    false,
  );
});
test('model rankings reject foreign or repeated IDs', () => {
  const allowed = new Set(['a', 'b']);
  assert.deepEqual(validateRankedIds({ rankedIds: ['a'] }, allowed), ['a']);
  for (const value of [
    { rankedIds: ['x'] },
    { rankedIds: ['a', 'a'] },
    { rankedIds: ['a'], extra: true },
  ])
    assert.equal(validateRankedIds(value, allowed), null);
});
const config = {
  dataset: {
    kind: 'SYNTHETIC_LABELED',
    documents: [
      { id: 'a', text: 'fixture' },
      { id: 'b', text: 'fixture' },
    ],
    queries: [q],
  },
  models: ['fixture-a', 'fixture-b'],
  maxCalls: 2,
  maxReportedCredits: 1,
  timeoutMs: 1000,
  maxCompletionTokens: 20,
  apiKey: 'synthetic',
};
const metered = async (
  _key,
  _model,
  _signal,
  _schema,
  _prompt,
  data,
  _max,
  report,
) => {
  assert.equal(Object.hasOwn(data, 'relevantIds'), false);
  report({
    outcome: 'response_received',
    durationMs: 50,
    usage: { prompt_tokens: 30, completion_tokens: 5, cost: 0.001 },
  });
  return { rankedIds: ['a', 'b'] };
};
test('balanced comparison uses same unlabeled workload', async () => {
  const r = await benchmarkModels({ ...config, request: metered });
  assert.equal(r.comparisonComplete, true);
  assert.equal(r.calls, 2);
  assert.equal(r.results[0].retrieval.recall, 1);
  assert.equal(r.productionAuthorized, false);
});
test('missing metering stops further calls', async () => {
  const r = await benchmarkModels({
    ...config,
    request: async () => ({ rankedIds: ['a'] }),
  });
  assert.equal(r.calls, 1);
  assert.equal(r.comparisonComplete, false);
  assert.equal(r.stopReason, 'METERING_MISSING_OR_INVALID');
});
test('insufficient workload budget refuses before calling model', async () => {
  await assert.rejects(
    benchmarkModels({ ...config, maxCalls: 1, request: metered }),
    /INSUFFICIENT_CALL_BUDGET/,
  );
});
test('spend threshold stops next call, not guaranteed invoice cap', async () => {
  const r = await benchmarkModels({
    ...config,
    maxReportedCredits: 0.0005,
    request: metered,
  });
  assert.equal(r.calls, 1);
  assert.equal(r.comparisonComplete, false);
  assert.equal(r.stopReason, 'BUDGET_THRESHOLD');
});
