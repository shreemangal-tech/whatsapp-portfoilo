import { readFile } from 'node:fs/promises';
import console from 'node:console';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { assessPromotion } from './promotion-gate.mjs';
import { evaluateRetrieval, summarizeTurns } from './evaluation-metrics.mjs';
import {
  evaluateReviewedAnswers,
  reconcileCosts,
} from './reviewed-quality.mjs';

// Aggregate only sanitized labels, counts and opaque evidence references.
// No customer messages, credentials, provider payloads or deployment action.
// External reviewers must authenticate all provenance references.
export function assessReleaseBundle(bundle, policy) {
  if (
    !bundle ||
    !/^[0-9a-f]{40}$/.test(bundle.releaseSha) ||
    !['ANONYMIZED_LABELED', 'SYNTHETIC_LABELED'].includes(bundle.datasetKind) ||
    typeof bundle.reviewedBy !== 'string' ||
    !bundle.reviewedBy.trim() ||
    !Array.isArray(bundle.rankings) ||
    !Array.isArray(bundle.attestations)
  )
    throw Error('RELEASE_BUNDLE_INVALID');
  const refs = new Map();
  const required = [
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
  for (const a of bundle.attestations) {
    if (
      !required.includes(a.kind) ||
      refs.has(a.kind) ||
      a.releaseSha !== bundle.releaseSha ||
      !['PASS', 'FAIL', 'NOT_RUN'].includes(a.result) ||
      typeof a.evidenceRef !== 'string' ||
      !a.evidenceRef.trim()
    )
      throw Error('RELEASE_ATTESTATION_INVALID');
    refs.set(a.kind, a);
  }
  const passed = (key) => refs.get(key)?.result === 'PASS';
  const rankings = new Map(bundle.rankings.map((r) => [r.id, r.rankedIds]));
  if (rankings.size !== bundle.rankings.length)
    throw Error('RELEASE_RANKING_DUPLICATE');
  const retrieval = evaluateRetrieval(bundle.retrievalLabels, rankings, 10);
  const metrics = summarizeTurns(bundle.turns);
  const quality = evaluateReviewedAnswers(
    bundle.answerLabels,
    bundle.answerReviews,
  );
  const costs = reconcileCosts(bundle.costs);
  const languages = policy.requiredLanguages;
  const validLanguages =
    Array.isArray(languages) &&
    languages.length >= 2 &&
    new Set(languages).size === languages.length &&
    languages.every(
      (l) => typeof l === 'string' && /^[a-z][a-z0-9-]{1,31}$/i.test(l),
    ) &&
    Number.isSafeInteger(policy.minLanguageQueries) &&
    policy.minLanguageQueries >= 10 &&
    Number.isFinite(policy.minLanguageRecall) &&
    policy.minLanguageRecall >= 0.85 &&
    policy.minLanguageRecall <= 1;
  const languageGate =
    validLanguages &&
    languages.every((language) => {
      const retrievalGroup = retrieval.groups['language:' + language];
      const answerGroup = Object.hasOwn(quality.languages, language)
        ? quality.languages[language]
        : null;
      return (
        retrievalGroup?.queries >= policy.minLanguageQueries &&
        retrievalGroup.recall >= policy.minLanguageRecall &&
        answerGroup?.queries >= policy.minLanguageQueries &&
        answerGroup.accuracy >= policy.minAnswerAccuracy &&
        answerGroup.answerable >= policy.minLanguageQueries &&
        Number.isFinite(answerGroup.falseRejectionRate) &&
        answerGroup.falseRejectionRate < policy.maxFalseRejection
      );
    });
  const labelsByKind = new Set(bundle.answerLabels.map((label) => label.kind));
  const qualityReviewed =
    languageGate &&
    labelsByKind.has('AMBIGUOUS') &&
    labelsByKind.has('UNANSWERABLE') &&
    quality.queries >= policy.minQueries &&
    quality.unsafe === 0 &&
    quality.failures === 0 &&
    quality.falseRejection.rate !== null &&
    quality.falseRejection.rate < policy.maxFalseRejection &&
    // Correctness for answerable, ambiguous and unknown requests separately
    // is independently reviewed, not just model self-reported success.
    quality.accuracy >= policy.minAnswerAccuracy;
  const evidence = {
    ...Object.fromEntries(required.slice(0, 9).map((k) => [k, passed(k)])),
    datasetKind: bundle.datasetKind,
    retrieval,
    metrics,
    realModelQualityReviewed: qualityReviewed,
    falseRejection: quality.falseRejection,
    invoiceReconciled: costs.reconciled,
    chaos: Object.fromEntries(
      required.slice(9).map((k) => [k, passed(k) ? 'PASS' : 'NOT_VERIFIED']),
    ),
    currentPercent: bundle.currentPercent,
  };
  const decision = assessPromotion(evidence, policy);
  if (!languageGate) {
    decision.eligible = false;
    decision.nextPercent = null;
    decision.blockers.push('MULTILINGUAL_QUALITY_GATE');
  }
  // An extra proposed engineering check: overall answer quality >= 90%.
  // Never accept an invalid or relaxed quality floor.
  if (
    !Number.isFinite(policy.minAnswerAccuracy) ||
    policy.minAnswerAccuracy < 0.9 ||
    policy.minAnswerAccuracy > 1
  ) {
    decision.eligible = false;
    decision.nextPercent = null;
    decision.blockers.push('INVALID_ANSWER_QUALITY_POLICY');
  }
  return {
    releaseSha: bundle.releaseSha,
    datasetKind: bundle.datasetKind,
    retrieval,
    metrics,
    quality,
    costs,
    decision,
    externalEvidenceAuthenticationRequired: true,
    deployAuthorized: false,
  };
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  if (process.argv.length !== 4)
    throw Error('USAGE: node release-evidence.mjs bundle.json policy.json');
  const bundle = JSON.parse(await readFile(process.argv[2], 'utf8'));
  const policy = JSON.parse(await readFile(process.argv[3], 'utf8'));
  const result = assessReleaseBundle(bundle, policy);
  console.log(JSON.stringify(result, null, 2));
  if (!result.decision.eligible) process.exitCode = 1;
}
