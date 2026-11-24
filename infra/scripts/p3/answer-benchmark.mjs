import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// Run only as a standalone process. The existing verified reply function is
// deliberately reused; this is not the unaccepted V2 end-to-end pipeline.
export async function collectAnswerCandidates({
  fixtures,
  selectAnswer,
  maxCalls,
  maxCredits,
  installFetchGuard,
}) {
  if (
    !Array.isArray(fixtures) ||
    !fixtures.length ||
    typeof selectAnswer !== 'function' ||
    typeof installFetchGuard !== 'function' ||
    !Number.isSafeInteger(maxCalls) ||
    maxCalls < 1 ||
    maxCalls > 2000 ||
    !Number.isFinite(maxCredits) ||
    maxCredits <= 0
  )
    throw Error('ANSWER_BENCHMARK_CONFIG_INVALID');
  let calls = 0,
    credits = 0,
    stopReason = null;
  const rows = [];
  const restore = installFetchGuard(() => {
    if (calls >= maxCalls || credits >= maxCredits || stopReason) {
      stopReason ??= 'BUDGET_THRESHOLD';
      throw Error('ANSWER_BENCHMARK_BUDGET_EXHAUSTED');
    }
    calls++;
  });
  try {
    for (const fixture of fixtures) {
      if (stopReason || calls >= maxCalls || credits >= maxCredits) break;
      const reports = [];
      let answer = null,
        failed = false;
      const before = calls;
      const started = performance.now();
      try {
        answer = await selectAnswer(fixture.query, fixture.facts, [], (r) => {
          reports.push(r);
          const u = r.usage;
          if (
            !u ||
            !Number.isFinite(u.cost) ||
            u.cost < 0 ||
            !Number.isSafeInteger(u.prompt_tokens) ||
            u.prompt_tokens < 0 ||
            !Number.isSafeInteger(u.completion_tokens) ||
            u.completion_tokens < 0
          ) {
            stopReason = 'USAGE_UNVERIFIED';
          } else {
            credits += u.cost;
          }
        });
      } catch {
        failed = true;
      }
      if (calls - before !== reports.length) stopReason = 'USAGE_UNVERIFIED';
      rows.push({
        id: fixture.id,
        language: fixture.language,
        outcome: failed ? 'ERROR' : answer ? 'CANDIDATE' : 'NO_CANDIDATE',
        answer: answer
          ? {
              reply: answer.reply,
              missingTopics: answer.missingTopics ?? [],
              ownerFollowUpRequired: answer.ownerFollowUpRequired ?? false,
              evidence: answer.evidence,
            }
          : null,
        durationMs: Math.round(performance.now() - started),
        providerCalls: calls - before,
        usage: reports.map(({ stage, outcome, durationMs, usage }) => ({
          stage,
          outcome,
          durationMs,
          usage,
        })),
        independentlyReviewed: false,
      });
    }
  } finally {
    restore();
  }
  return {
    rows,
    calls,
    reportedCredits: credits,
    stopReason,
    complete: rows.length === fixtures.length && !stopReason,
    deployAuthorized: false,
  };
}

// CLI cannot accept a customer corpus. Restricted test account/key and
// explicit paid approval are required. The synthetic output file is private.
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  if (process.env.P3_ALLOW_PAID_ANSWER_BENCHMARK !== 'true')
    throw Error('PAID_ANSWER_BENCHMARK_NOT_APPROVED');
  const model = process.env.OPENROUTER_MODEL?.trim();
  if (
    !model ||
    !process.env.OPENROUTER_API_KEY?.trim() ||
    !process.env.P3_ANSWER_OUTPUT
  )
    throw Error('ANSWER_BENCHMARK_ENV_MISSING');
  const data = JSON.parse(
    await readFile(
      new URL('./synthetic-answers.json', import.meta.url),
      'utf8',
    ),
  );
  if (data.kind !== 'SYNTHETIC_LABELED') throw Error('SYNTHETIC_ONLY');
  const { selectBusinessAnswer } =
    await import('../../../apps/api/dist/portfolio/portfolio-openrouter.service.js');
  const result = await collectAnswerCandidates({
    fixtures: data.fixtures,
    selectAnswer: selectBusinessAnswer,
    maxCalls: Number(process.env.P3_MAX_CALLS),
    maxCredits: Number(process.env.P3_MAX_REPORTED_CREDITS),
    installFetchGuard(reserve) {
      const original = globalThis.fetch;
      globalThis.fetch = async (url, options) => {
        if (String(url) !== 'https://openrouter.ai/api/v1/chat/completions')
          throw Error('UNEXPECTED_BENCHMARK_NETWORK_CALL');
        reserve();
        return original(url, { ...options, redirect: 'error' });
      };
      return () => {
        globalThis.fetch = original;
      };
    },
  });
  await writeFile(
    process.env.P3_ANSWER_OUTPUT,
    JSON.stringify({ model, datasetKind: data.kind, ...result }, null, 2),
    { flag: 'wx', mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      model,
      cases: result.rows.length,
      complete: result.complete,
      calls: result.calls,
      reportedCredits: result.reportedCredits,
      stopReason: result.stopReason,
    }),
  );
  if (!result.complete) process.exitCode = 1;
}
