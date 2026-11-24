// P3 offline evaluation. No provider calls, customer records or database writes.
export function percentile(values, p) {
  if (
    !Array.isArray(values) ||
    !Number.isFinite(p) ||
    p <= 0 ||
    p > 1 ||
    values.some((v) => !Number.isFinite(v) || v < 0)
  )
    throw Error('INVALID_METRIC');
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(p * sorted.length) - 1];
}

export function evaluateRetrieval(fixtures, rankings, k = 10) {
  if (!Number.isSafeInteger(k) || k < 1 || !fixtures.length)
    throw Error('INVALID_EVAL');
  const ids = new Set();
  const groups = new Map();
  let sum = 0,
    hits = 0;
  for (const fixture of fixtures) {
    if (
      !fixture.id ||
      ids.has(fixture.id) ||
      !fixture.language ||
      !fixture.queryType ||
      !Array.isArray(fixture.relevantIds) ||
      !fixture.relevantIds.length ||
      new Set(fixture.relevantIds).size !== fixture.relevantIds.length
    )
      throw Error('INVALID_FIXTURE');
    ids.add(fixture.id);
    const ranking = rankings.get(fixture.id);
    if (!Array.isArray(ranking) || new Set(ranking).size !== ranking.length)
      throw Error('MISSING_OR_DUPLICATE_RANKING');
    const retrieved = new Set(ranking.slice(0, k));
    const count = fixture.relevantIds.filter((id) => retrieved.has(id)).length;
    const recall = count / fixture.relevantIds.length;
    sum += recall;
    hits += Number(count > 0);
    for (const group of [
      'language:' + fixture.language,
      'type:' + fixture.queryType,
    ]) {
      const stat = groups.get(group) ?? { queries: 0, recallSum: 0, hits: 0 };
      stat.queries++;
      stat.recallSum += recall;
      stat.hits += Number(count > 0);
      groups.set(group, stat);
    }
  }
  if (rankings.size !== ids.size) throw Error('UNEXPECTED_RANKING');
  return {
    queries: fixtures.length,
    k,
    recall: sum / fixtures.length,
    hitRate: hits / fixtures.length,
    groups: Object.fromEntries(
      [...groups].map(([key, v]) => [
        key,
        {
          queries: v.queries,
          recall: v.recallSum / v.queries,
          hitRate: v.hits / v.queries,
        },
      ]),
    ),
  };
}

// Input rows represent complete logical turns, including failed attempts.
export function summarizeTurns(rows) {
  const ids = new Set();
  const counts = {
    expected: 0,
    unexplained: 0,
    unaccounted: 0,
    unsupportedHighImpact: 0,
    crossTenantLeaks: 0,
    overlaps: 0,
    resurrectedMemory: 0,
    knownCostTurns: 0,
    resolvedRequests: 0,
    eligibleGrounded: 0,
    eligibleFast: 0,
    acceptedGrounded: 0,
    acceptedFast: 0,
  };
  let totalReportedCostMicros = 0;
  const ack = [],
    fast = [],
    grounded = [],
    inclusive = [];
  for (const r of rows) {
    if (
      !r.id ||
      ids.has(r.id) ||
      typeof r.expectedReply !== 'boolean' ||
      ![
        'ACCEPTED',
        'DELIVERED',
        'OWNER_CAPTURED',
        'EXPLICIT_SUPPRESSION',
        'FAILED',
        'UNKNOWN',
      ].includes(r.outcome)
    )
      throw Error('INVALID_TURN');
    ids.add(r.id);
    for (const key of [
      'unaccounted',
      'unsupportedHighImpact',
      'crossTenantLeaks',
      'overlaps',
      'resurrectedMemory',
      'resolvedRequests',
    ]) {
      if (!Number.isSafeInteger(r[key]) || r[key] < 0)
        throw Error('INVALID_COUNT');
      counts[key] += r[key];
    }
    if (r.expectedReply) {
      counts.expected++;
      if (r.outcome === 'UNKNOWN') counts.unexplained++;
    }
    const accepted = ['ACCEPTED', 'DELIVERED'].includes(r.outcome);
    for (const key of ['ackMs', 'acceptanceMs', 'inclusiveAcceptanceMs']) {
      if (r[key] !== null && (!Number.isFinite(r[key]) || r[key] < 0))
        throw Error('INVALID_LATENCY');
    }
    if (r.ackMs !== null) ack.push(r.ackMs);
    if (r.expectedReply && r.path === 'GROUNDED') counts.eligibleGrounded++;
    if (r.expectedReply && r.path === 'FAST') counts.eligibleFast++;
    if (accepted && r.acceptanceMs !== null && r.expectedReply) {
      if (r.path === 'GROUNDED') {
        grounded.push(r.acceptanceMs);
        counts.acceptedGrounded++;
      }
      if (r.path === 'FAST') {
        fast.push(r.acceptanceMs);
        counts.acceptedFast++;
      }
    }
    if (accepted && r.inclusiveAcceptanceMs !== null)
      inclusive.push(r.inclusiveAcceptanceMs);
    if (r.reportedCostMicros !== null) {
      if (
        !Number.isSafeInteger(r.reportedCostMicros) ||
        r.reportedCostMicros < 0
      )
        throw Error('INVALID_COST');
      counts.knownCostTurns++;
      totalReportedCostMicros += r.reportedCostMicros;
      if (!Number.isSafeInteger(totalReportedCostMicros))
        throw Error('COST_OVERFLOW');
    }
  }
  const latency = (v) => ({
    samples: v.length,
    p50: percentile(v, 0.5),
    p95: percentile(v, 0.95),
    p99: percentile(v, 0.99),
  });
  return {
    turns: rows.length,
    ...counts,
    silenceRate: counts.expected ? counts.unexplained / counts.expected : null,
    ack: latency(ack),
    fast: latency(fast),
    grounded: latency(grounded),
    inclusive: latency(inclusive),
    reportedCostMicros: totalReportedCostMicros,
    completeCost: rows.length > 0 && counts.knownCostTurns === rows.length,
    costPerResolvedRequestMicros:
      rows.length > 0 &&
      counts.knownCostTurns === rows.length &&
      counts.resolvedRequests
        ? totalReportedCostMicros / counts.resolvedRequests
        : null,
  };
}
