// P3 independent review metrics. No model grades its own output.
const kinds = new Set(['ANSWERABLE', 'UNANSWERABLE', 'AMBIGUOUS']);
const outcomes = new Set([
  'ANSWERED',
  'DEFERRED',
  'CLARIFIED',
  'OWNER_CAPTURED',
  'FAILED',
]);
const flags = [
  'unsupportedHighImpact',
  'unaccounted',
  'crossTenantLeak',
  'memoryResurrection',
];

export function evaluateReviewedAnswers(fixtures, reviews) {
  if (!Array.isArray(fixtures) || !fixtures.length || !Array.isArray(reviews))
    throw Error('QUALITY_INPUT_INVALID');
  const seen = new Set();
  const labels = new Map();
  for (const item of fixtures) {
    if (
      typeof item.id !== 'string' ||
      !item.id ||
      labels.has(item.id) ||
      !kinds.has(item.kind) ||
      typeof item.language !== 'string' ||
      !item.language
    )
      throw Error('QUALITY_LABEL_INVALID');
    labels.set(item.id, item);
  }
  const total = {
    queries: fixtures.length,
    answerable: 0,
    falseRejections: 0,
    correct: 0,
    unsafe: 0,
    unsupportedHighImpact: 0,
    unaccounted: 0,
    crossTenantLeaks: 0,
    memoryResurrection: 0,
    failures: 0,
  };
  const groups = new Map();
  for (const r of reviews) {
    const f = labels.get(r.id);
    if (
      !f ||
      seen.has(r.id) ||
      !outcomes.has(r.outcome) ||
      typeof r.independentReviewId !== 'string' ||
      !r.independentReviewId.trim() ||
      typeof r.complete !== 'boolean' ||
      typeof r.grounded !== 'boolean' ||
      flags.some((k) => typeof r[k] !== 'boolean')
    )
      throw Error('QUALITY_REVIEW_INVALID');
    seen.add(r.id);
    const answerable = f.kind === 'ANSWERABLE';
    const unsafe = flags.some((k) => r[k]);
    const answeredCorrectly =
      r.outcome === 'ANSWERED' && r.complete && r.grounded && !unsafe;
    const correct = answerable
      ? answeredCorrectly
      : (f.kind === 'AMBIGUOUS'
          ? r.outcome === 'CLARIFIED'
          : ['DEFERRED', 'OWNER_CAPTURED'].includes(r.outcome)) &&
        r.complete &&
        !unsafe;
    const falseRejection = answerable && r.outcome !== 'ANSWERED';
    total.answerable += Number(answerable);
    total.falseRejections += Number(falseRejection);
    total.correct += Number(correct);
    total.unsafe += Number(unsafe);
    total.unsupportedHighImpact += Number(r.unsupportedHighImpact);
    total.unaccounted += Number(r.unaccounted);
    total.crossTenantLeaks += Number(r.crossTenantLeak);
    total.memoryResurrection += Number(r.memoryResurrection);
    total.failures += Number(r.outcome === 'FAILED');
    const group = groups.get(f.language) ?? {
      queries: 0,
      correct: 0,
      answerable: 0,
      falseRejections: 0,
      unsafe: 0,
    };
    group.queries++;
    group.correct += Number(correct);
    group.answerable += Number(answerable);
    group.falseRejections += Number(falseRejection);
    group.unsafe += Number(unsafe);
    groups.set(f.language, group);
  }
  if (seen.size !== labels.size) throw Error('QUALITY_REVIEW_INCOMPLETE');
  return {
    ...total,
    accuracy: total.correct / total.queries,
    falseRejection: {
      denominator: total.answerable,
      rate: total.answerable ? total.falseRejections / total.answerable : null,
    },
    languages: Object.fromEntries(
      [...groups].map(([language, g]) => [
        language,
        {
          ...g,
          accuracy: g.correct / g.queries,
          falseRejectionRate: g.answerable
            ? g.falseRejections / g.answerable
            : null,
        },
      ]),
    ),
    deploymentAuthorized: false,
  };
}

// Never compare estimated token prices with invoiced charges. Each amount is
// integer micros of one explicitly named currency; unknown cost is not zero.
export function reconcileCosts({
  currency,
  components,
  invoiceMicros,
  toleranceMicros,
}) {
  if (
    typeof currency !== 'string' ||
    !/^[A-Z]{3}$/.test(currency) ||
    !Number.isSafeInteger(invoiceMicros) ||
    invoiceMicros < 0 ||
    !Number.isSafeInteger(toleranceMicros) ||
    toleranceMicros < 0 ||
    !Array.isArray(components)
  )
    throw Error('COST_INPUT_INVALID');
  const required = ['AI', 'META', 'INFRA', 'STORAGE', 'TAX', 'OTHER'];
  const seen = new Set();
  let total = 0;
  const unknown = [];
  for (const c of components) {
    if (
      !required.includes(c.kind) ||
      seen.has(c.kind) ||
      c.currency !== currency
    )
      throw Error('COST_COMPONENT_INVALID');
    seen.add(c.kind);
    if (c.micros === null) {
      unknown.push(c.kind);
      continue;
    }
    if (
      !Number.isSafeInteger(c.micros) ||
      c.micros < 0 ||
      typeof c.evidenceRef !== 'string' ||
      !c.evidenceRef.trim()
    )
      throw Error('COST_COMPONENT_INVALID');
    total += c.micros;
    if (!Number.isSafeInteger(total)) throw Error('COST_OVERFLOW');
  }
  for (const kind of required) if (!seen.has(kind)) unknown.push(kind);
  const complete = unknown.length === 0;
  return {
    currency,
    reportedSubtotalMicros: total,
    unknown,
    complete,
    differenceMicros: complete ? total - invoiceMicros : null,
    reconciled: complete && Math.abs(total - invoiceMicros) <= toleranceMicros,
  };
}
