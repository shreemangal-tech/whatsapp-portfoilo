// Offline decision aid, not a deployment command. The external release review
// must authenticate the evidence. All thresholds are explicit policy inputs.
export function assessPromotion(evidence, policy) {
  const validPolicy =
    policy &&
    Number.isSafeInteger(policy.minQueries) &&
    policy.minQueries >= 200 &&
    Number.isSafeInteger(policy.minTurns) &&
    policy.minTurns >= 200 &&
    Number.isSafeInteger(policy.minPathSamples) &&
    policy.minPathSamples >= 1 &&
    Number.isFinite(policy.minRecall) &&
    policy.minRecall >= 0.85 &&
    policy.minRecall <= 1 &&
    Number.isFinite(policy.maxSilence) &&
    policy.maxSilence > 0 &&
    policy.maxSilence <= 0.002 &&
    Number.isFinite(policy.maxFalseRejection) &&
    policy.maxFalseRejection > 0 &&
    policy.maxFalseRejection <= 0.05 &&
    Number.isFinite(policy.ackP95Ms) &&
    policy.ackP95Ms > 0 &&
    policy.ackP95Ms <= 150 &&
    Number.isFinite(policy.fastP95Ms) &&
    policy.fastP95Ms > 0 &&
    policy.fastP95Ms <= 1500 &&
    Number.isFinite(policy.groundedP95Ms) &&
    policy.groundedP95Ms > 0 &&
    policy.groundedP95Ms <= 7000;
  if (!validPolicy || !evidence || typeof evidence !== 'object')
    return {
      eligible: false,
      blockers: ['INVALID_GATE_INPUT'],
      nextPercent: null,
      deployAuthorized: false,
    };
  const blockers = [];
  const require = (condition, reason) => {
    if (!condition) blockers.push(reason);
  };
  require(evidence.p0 === true &&
    evidence.p1 === true &&
    evidence.p2 === true, 'PRIOR_PHASES_NOT_ACCEPTED');
  require(evidence.fullCi === true &&
    evidence.dbRedis === true &&
    evidence.providerVerified === true, 'INTEGRATION_NOT_VERIFIED');
  require(evidence.privacyApproved === true &&
    evidence.rollbackRehearsed === true, 'PRIVACY_OR_ROLLBACK_MISSING');
  require(evidence.datasetKind === 'ANONYMIZED_LABELED' &&
    evidence.retrieval?.queries >= policy.minQueries &&
    evidence.retrieval?.k === 10 &&
    Number.isFinite(evidence.retrieval?.recall) &&
    evidence.retrieval.recall <= 1 &&
    evidence.retrieval.recall >= policy.minRecall, 'RETRIEVAL_GATE');
  const m = evidence.metrics;
  require(Number.isSafeInteger(m?.turns) &&
    Number.isSafeInteger(m?.expected) &&
    m.expected <= m.turns, 'INVALID_SAMPLE_COUNTS');
  require(evidence.realModelQualityReviewed === true &&
    evidence.deliveryTraceReviewed === true, 'QUALITY_REVIEW_MISSING');
  require(m?.turns >= policy.minTurns && m?.expected > 0, 'TURN_SAMPLE_GATE');
  require(m?.silenceRate !== null &&
    Number.isFinite(m?.silenceRate) &&
    m.silenceRate >= 0 &&
    m.silenceRate < policy.maxSilence, 'SILENCE_GATE');
  require([
    'unaccounted',
    'unsupportedHighImpact',
    'crossTenantLeaks',
    'overlaps',
    'resurrectedMemory',
  ].every((k) => m?.[k] === 0), 'INVARIANT_GATE');
  require(m?.ack?.samples >= policy.minTurns &&
    m.ack.p95 !== null &&
    Number.isFinite(m.ack.p95) &&
    m.ack.p95 >= 0 &&
    m.ack.p95 < policy.ackP95Ms, 'ACK_GATE');
  require(m?.eligibleFast >= policy.minPathSamples &&
    m.acceptedFast === m.eligibleFast &&
    m.fast?.p95 !== null &&
    Number.isFinite(m.fast?.p95) &&
    m.fast.p95 >= 0 &&
    m.fast.p95 < policy.fastP95Ms, 'FAST_GATE');
  require(m?.eligibleGrounded >= policy.minPathSamples &&
    m.acceptedGrounded === m.eligibleGrounded &&
    m.grounded?.p95 !== null &&
    Number.isFinite(m.grounded?.p95) &&
    m.grounded.p95 >= 0 &&
    m.grounded.p95 < policy.groundedP95Ms, 'GROUNDED_GATE');
  require(evidence.falseRejection?.denominator >= policy.minQueries &&
    Number.isFinite(evidence.falseRejection?.rate) &&
    evidence.falseRejection.rate >= 0 &&
    evidence.falseRejection.rate <
      policy.maxFalseRejection, 'FALSE_REJECTION_GATE');
  require(m?.completeCost === true &&
    evidence.invoiceReconciled === true, 'COST_EVIDENCE_MISSING');
  require([
    'redisRestart',
    'workerKill',
    'dbDisconnect',
    'metaAmbiguous',
    'llmOutage',
  ].every((k) => evidence.chaos?.[k] === 'PASS'), 'CHAOS_GATE');
  const next = [0, 10, 50].includes(evidence.currentPercent)
    ? { 0: 10, 10: 50, 50: 100 }[evidence.currentPercent]
    : undefined;
  require(next !== undefined, 'INVALID_COHORT_TRANSITION');
  return {
    eligible: blockers.length === 0,
    blockers,
    nextPercent: blockers.length === 0 ? next : null,
    deployAuthorized: false,
  };
}
