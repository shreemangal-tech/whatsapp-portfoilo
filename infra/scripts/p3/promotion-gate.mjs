// Offline decision aid, not a deployment command. The external release review
// must authenticate the evidence. All thresholds are explicit policy inputs.
export function assessPromotion(evidence, policy) {
  const blockers=[];
  const require=(condition,reason)=>{if(!condition)blockers.push(reason)};
  require(evidence.p0===true&&evidence.p1===true&&evidence.p2===true,'PRIOR_PHASES_NOT_ACCEPTED');
  require(evidence.fullCi===true&&evidence.dbRedis===true&&evidence.providerVerified===true,'INTEGRATION_NOT_VERIFIED');
  require(evidence.privacyApproved===true&&evidence.rollbackRehearsed===true,'PRIVACY_OR_ROLLBACK_MISSING');
  require(evidence.datasetKind==='ANONYMIZED_LABELED'&&evidence.retrieval?.queries>=policy.minQueries&&
    evidence.retrieval?.k===10&&evidence.retrieval?.recall>=policy.minRecall,'RETRIEVAL_GATE');
  const m=evidence.metrics;
  require(m?.turns>=policy.minTurns&&m?.expected>0,'TURN_SAMPLE_GATE');
  require(m?.silenceRate!==null&&Number.isFinite(m?.silenceRate)&&m.silenceRate<policy.maxSilence,'SILENCE_GATE');
  require(['unaccounted','unsupportedHighImpact','crossTenantLeaks','overlaps','resurrectedMemory'].every(k=>m?.[k]===0),'INVARIANT_GATE');
  require(m?.ack?.samples>=policy.minTurns&&m.ack.p95!==null&&m.ack.p95<policy.ackP95Ms,'ACK_GATE');
  require(m?.eligibleFast>=policy.minPathSamples&&m.acceptedFast===m.eligibleFast&&m.fast?.p95!==null&&m.fast?.p95<policy.fastP95Ms,'FAST_GATE');
  require(m?.eligibleGrounded>=policy.minPathSamples&&m.acceptedGrounded===m.eligibleGrounded&&m.grounded?.p95!==null&&m.grounded?.p95<policy.groundedP95Ms,'GROUNDED_GATE');
  require(evidence.falseRejection?.denominator>=policy.minQueries&&Number.isFinite(evidence.falseRejection?.rate)&&
    evidence.falseRejection.rate>=0&&evidence.falseRejection.rate<policy.maxFalseRejection,'FALSE_REJECTION_GATE');
  require(m?.completeCost===true&&evidence.invoiceReconciled===true,'COST_EVIDENCE_MISSING');
  require(['redisRestart','workerKill','dbDisconnect','metaAmbiguous','llmOutage'].every(k=>evidence.chaos?.[k]==='PASS'),'CHAOS_GATE');
  const next={0:10,10:50,50:100}[evidence.currentPercent];
  require(next!==undefined,'INVALID_COHORT_TRANSITION');
  return {eligible:blockers.length===0,blockers,nextPercent:blockers.length===0?next:null,deployAuthorized:false};
}
