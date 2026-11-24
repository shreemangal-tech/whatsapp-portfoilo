// Conservative context packing: mandatory evidence is never silently dropped.
// A caller must supply a measured tokenizer and token budget for the chosen
// provider/model. This planner is offline until P1's projection is accepted.
export function packContext({
  mandatory,
  optional,
  budgetTokens,
  countTokens,
}) {
  if (
    !Number.isSafeInteger(budgetTokens) ||
    budgetTokens < 1 ||
    typeof countTokens !== 'function'
  )
    throw Error('INVALID_CONTEXT_BUDGET');
  const ids = new Set();
  for (const block of [...mandatory, ...optional]) {
    if (!block.id || ids.has(block.id) || typeof block.text !== 'string')
      throw Error('INVALID_CONTEXT_BLOCK');
    ids.add(block.id);
  }
  const count = (blocks) => {
    const n = countTokens(JSON.stringify(blocks));
    if (!Number.isSafeInteger(n) || n < 0) throw Error('INVALID_TOKEN_COUNT');
    return n;
  };
  const selected = structuredClone(mandatory);
  const requiredTokens = count(selected);
  if (requiredTokens > budgetTokens)
    return {
      status: 'REQUIRES_CHUNKING',
      requiredTokens,
      budgetTokens,
      mandatoryIds: mandatory.map((b) => b.id),
    };
  const omitted = [];
  for (const block of optional) {
    const trial = [...selected, block];
    if (count(trial) <= budgetTokens) selected.push(structuredClone(block));
    else omitted.push(block.id);
  }
  return {
    status: 'READY',
    selected,
    omitted,
    tokens: count(selected),
    budgetTokens,
  };
}

// No private customer context, memory, current workflow or obligations can
// be cached. Static prefix benefits need measured provider evidence.
export function assessStaticPrefixCache(e) {
  if (
    e.privacyApproved !== true ||
    e.providerVerified !== true ||
    e.staticTenantApproved !== true ||
    e.containsCustomerData !== false ||
    e.isolatedTenantKey !== true ||
    e.revisionInvalidationVerified !== true ||
    !Number.isSafeInteger(e.samples) ||
    e.samples < 200 ||
    !Number.isFinite(e.baselineCost) ||
    e.baselineCost <= 0 ||
    !Number.isFinite(e.cachedCost) ||
    e.cachedCost < 0 ||
    !Number.isFinite(e.baselineP95) ||
    e.baselineP95 < 0 ||
    !Number.isFinite(e.cachedP95) ||
    e.cachedP95 < 0 ||
    e.qualityNonInferior !== true
  )
    return { eligible: false, reason: 'EVIDENCE_MISSING' };
  return {
    eligible: e.cachedCost < e.baselineCost && e.cachedP95 <= e.baselineP95,
    reason:
      e.cachedCost < e.baselineCost && e.cachedP95 <= e.baselineP95
        ? 'MEASURED_BENEFIT'
        : 'NO_MEASURED_BENEFIT',
  };
}
