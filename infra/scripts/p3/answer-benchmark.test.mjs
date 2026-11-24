import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectAnswerCandidates } from './answer-benchmark.mjs';
const fixtures = ['one', 'two'].map((id) => ({
  id,
  language: 'en',
  query: 'fixture',
  facts: [],
}));
function setup(mode) {
  let reserve,
    restored = false;
  return {
    restored: () => restored,
    config: {
      fixtures,
      maxCalls: 2,
      maxCredits: 1,
      installFetchGuard(fn) {
        reserve = fn;
        return () => {
          restored = true;
        };
      },
      async selectAnswer(_query, _facts, _history, report) {
        reserve();
        report({
          stage: 'generation',
          outcome: 'response_received',
          durationMs: 1,
          usage:
            mode === 'unmetered'
              ? null
              : { cost: 0.01, prompt_tokens: 5, completion_tokens: 5 },
        });
        return { reply: 'fixture', evidence: [] };
      },
    },
  };
}
test('collects unreviewed candidates and restores guard', async () => {
  const f = setup('normal');
  const result = await collectAnswerCandidates(f.config);
  assert.equal(result.complete, true);
  assert.equal(result.calls, 2);
  assert.equal(
    result.rows.every((r) => !r.independentlyReviewed),
    true,
  );
  assert.equal(result.deployAuthorized, false);
  assert.equal(f.restored(), true);
});
test('missing usage prevents further calls', async () => {
  const f = setup('unmetered');
  const result = await collectAnswerCandidates(f.config);
  assert.equal(result.complete, false);
  assert.equal(result.calls, 1);
  assert.equal(result.stopReason, 'USAGE_UNVERIFIED');
  assert.equal(f.restored(), true);
});
test('reported spend threshold stops future turns', async () => {
  const f = setup('normal');
  const result = await collectAnswerCandidates({
    ...f.config,
    maxCredits: 0.005,
  });
  assert.equal(result.calls, 1);
  assert.equal(result.complete, false);
});
