import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessReleaseBundle } from './release-evidence.mjs';

const sha = 'a'.repeat(40);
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
  minAnswerAccuracy: 0.9,
  requiredLanguages: ['en', 'hi', 'hinglish'],
  minLanguageQueries: 30,
  minLanguageRecall: 0.85,
};
const kinds = [
  'p0',
  'p1',
  'p2',
  'fullCi',
  'dbRedis',
  'providerVerified',
  'privacyApproved',
  'rollbackRehearsed',
  'deliveryTraceReviewed',
  'redisRestart',
  'workerKill',
  'dbDisconnect',
  'metaAmbiguous',
  'llmOutage',
];
function fixture() {
  const ids = Array.from({ length: 200 }, (_, i) => String(i));
  const language = (id) => ['en', 'hi', 'hinglish'][Number(id) % 3];
  return {
    releaseSha: sha,
    datasetKind: 'ANONYMIZED_LABELED',
    reviewedBy: 'fixture-reviewer',
    currentPercent: 0,
    attestations: kinds.map((kind) => ({
      kind,
      releaseSha: sha,
      result: 'PASS',
      evidenceRef: 'fixture',
    })),
    retrievalLabels: ids.map((id) => ({
      id,
      language: language(id),
      queryType: 'recall',
      relevantIds: ['source'],
    })),
    rankings: ids.map((id) => ({ id, rankedIds: ['source'] })),
    answerLabels: [
      ...ids.map((id) => ({ id, kind: 'ANSWERABLE', language: language(id) })),
      { id: 'ambiguous', kind: 'AMBIGUOUS', language: 'hi' },
      { id: 'unknown', kind: 'UNANSWERABLE', language: 'hinglish' },
    ],
    answerReviews: [
      ...ids.map((id) => ({
        id,
        independentReviewId: 'fixture',
        outcome: 'ANSWERED',
        complete: true,
        grounded: true,
        unsupportedHighImpact: false,
        unaccounted: false,
        crossTenantLeak: false,
        memoryResurrection: false,
      })),
      ...['ambiguous', 'unknown'].map((id) => ({
        id,
        independentReviewId: 'fixture',
        outcome: id === 'ambiguous' ? 'CLARIFIED' : 'DEFERRED',
        complete: true,
        grounded: true,
        unsupportedHighImpact: false,
        unaccounted: false,
        crossTenantLeak: false,
        memoryResurrection: false,
      })),
    ],
    turns: ids.map((id, i) => ({
      id,
      expectedReply: true,
      outcome: 'DELIVERED',
      path: i % 2 ? 'FAST' : 'GROUNDED',
      unaccounted: 0,
      unsupportedHighImpact: 0,
      crossTenantLeaks: 0,
      overlaps: 0,
      resurrectedMemory: 0,
      resolvedRequests: 1,
      ackMs: 20,
      acceptanceMs: 500,
      inclusiveAcceptanceMs: 600,
      reportedCostMicros: 1,
    })),
    costs: {
      currency: 'USD',
      invoiceMicros: 200,
      toleranceMicros: 0,
      components: ['AI', 'META', 'INFRA', 'STORAGE', 'TAX', 'OTHER'].map(
        (kind) => ({
          kind,
          currency: 'USD',
          micros: kind === 'AI' ? 200 : 0,
          evidenceRef: 'fixture',
        }),
      ),
    },
  };
}
test('complete fixture can return advice but not deployment authority', () => {
  const result = assessReleaseBundle(fixture(), policy);
  assert.equal(result.decision.eligible, true);
  assert.equal(result.deployAuthorized, false);
  assert.equal(result.externalEvidenceAuthenticationRequired, true);
});
test('synthetic or absent attestation blocks release', () => {
  const b = fixture();
  assert.equal(
    assessReleaseBundle({ ...b, datasetKind: 'SYNTHETIC_LABELED' }, policy)
      .decision.eligible,
    false,
  );
  assert.equal(
    assessReleaseBundle({ ...b, attestations: b.attestations.slice(1) }, policy)
      .decision.eligible,
    false,
  );
});
test('foreign release evidence cannot be reused', () => {
  const b = fixture();
  b.attestations[0].releaseSha = 'b'.repeat(40);
  assert.throws(() => assessReleaseBundle(b, policy), /ATTESTATION_INVALID/);
});
test('a failed review and unknown cost block release', () => {
  const b = fixture();
  b.answerReviews[0].unsupportedHighImpact = true;
  b.costs.components[0].micros = null;
  assert.equal(assessReleaseBundle(b, policy).decision.eligible, false);
});
test('missing and duplicate raw rankings cannot disappear', () => {
  const b = fixture();
  assert.throws(() =>
    assessReleaseBundle({ ...b, rankings: b.rankings.slice(1) }, policy),
  );
  assert.throws(() =>
    assessReleaseBundle(
      { ...b, rankings: [...b.rankings, b.rankings[0]] },
      policy,
    ),
  );
});
test('cannot relax answer quality floor', () => {
  assert.equal(
    assessReleaseBundle(fixture(), { ...policy, minAnswerAccuracy: 0.1 })
      .decision.eligible,
    false,
  );
});
test('aggregate retrieval cannot hide poor Hindi recall or missing unknown cases', () => {
  const b = fixture();
  // 20 Hindi misses leaves aggregate recall at 90%, still above 85%.
  for (const r of b.rankings.filter((r) => Number(r.id) % 3 === 1).slice(0, 20))
    r.rankedIds = [];
  const result = assessReleaseBundle(b, policy);
  assert.equal(result.retrieval.recall, 0.9);
  assert.equal(result.decision.eligible, false);
  assert.equal(
    result.decision.blockers.includes('MULTILINGUAL_QUALITY_GATE'),
    true,
  );
  const missing = fixture();
  missing.answerLabels = missing.answerLabels.filter(
    (r) => r.kind !== 'UNANSWERABLE',
  );
  missing.answerReviews = missing.answerReviews.filter(
    (r) => r.id !== 'unknown',
  );
  assert.equal(assessReleaseBundle(missing, policy).decision.eligible, false);
});

for (const language of policy.requiredLanguages) {
  test(`aggregate quality cannot hide excessive ${language} false rejection`, () => {
    const b = fixture();
    const ids = new Set(
      b.answerLabels
        .filter((r) => r.language === language && r.kind === 'ANSWERABLE')
        .slice(0, 4)
        .map((r) => r.id),
    );
    for (const review of b.answerReviews)
      if (ids.has(review.id)) review.outcome = 'DEFERRED';
    const result = assessReleaseBundle(b, policy);
    assert.equal(result.quality.falseRejection.rate, 0.02);
    assert.ok(result.quality.languages[language].accuracy >= 0.9);
    assert.ok(result.quality.languages[language].falseRejectionRate > 0.05);
    assert.equal(result.decision.eligible, false);
    assert.equal(result.decision.nextPercent, null);
    assert.ok(result.decision.blockers.includes('MULTILINGUAL_QUALITY_GATE'));
    assert.equal(result.deployAuthorized, false);
  });
}

test('required language needs enough answerable reviews to measure rejection', () => {
  for (const answerableCount of [0, policy.minLanguageQueries - 1]) {
    const b = fixture();
    let retained = 0;
    for (const label of b.answerLabels) {
      if (label.language !== 'hi' || label.kind !== 'ANSWERABLE') continue;
      if (retained++ < answerableCount) continue;
      label.kind = 'AMBIGUOUS';
      b.answerReviews.find((r) => r.id === label.id).outcome = 'CLARIFIED';
    }
    const result = assessReleaseBundle(b, policy);
    assert.equal(result.quality.languages.hi.accuracy, 1);
    assert.equal(result.decision.eligible, false);
    assert.ok(result.decision.blockers.includes('MULTILINGUAL_QUALITY_GATE'));
  }
});

test('each language may pass with measured false rejection below the limit', () => {
  const b = fixture();
  for (const language of policy.requiredLanguages) {
    const label = b.answerLabels.find(
      (r) => r.language === language && r.kind === 'ANSWERABLE',
    );
    b.answerReviews.find((r) => r.id === label.id).outcome = 'DEFERRED';
  }
  assert.equal(assessReleaseBundle(b, policy).decision.eligible, true);
});

test('per-language rejection threshold is strict at the policy boundary', () => {
  const b = fixture();
  const labels = b.answerLabels.filter(
    (r) => r.language === 'hi' && r.kind === 'ANSWERABLE',
  );
  const rejected = new Set(labels.slice(0, 3).map((r) => r.id));
  for (const review of b.answerReviews)
    if (rejected.has(review.id)) review.outcome = 'DEFERRED';
  const rate = rejected.size / labels.length;
  const atLimit = assessReleaseBundle(b, {
    ...policy,
    maxFalseRejection: rate,
  });
  assert.equal(atLimit.decision.eligible, false);
  assert.ok(atLimit.decision.blockers.includes('MULTILINGUAL_QUALITY_GATE'));
  assert.equal(
    assessReleaseBundle(b, { ...policy, maxFalseRejection: rate + 0.0001 })
      .decision.eligible,
    true,
  );
});
