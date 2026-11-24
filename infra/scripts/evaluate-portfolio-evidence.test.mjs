import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const source = (
  await readFile(
    new URL('./evaluate-portfolio-evidence.mjs', import.meta.url),
    'utf8',
  )
).replace(
  "await import('/app/dist/portfolio/portfolio-openrouter.service.js')",
  'globalThis.testApi',
);

async function probe(nativeFetch) {
  const events = [];
  const context = vm.createContext({
    Response,
    console: { log: (value) => events.push(JSON.parse(value)) },
    process: { env: {}, exitCode: 0 },
    fetch: nativeFetch,
  });
  context.testApi = {
    selectBusinessAnswer: async () => {
      try {
        await context.fetch('https://synthetic.invalid', {
          body: JSON.stringify({
            response_format: {
              json_schema: { name: 'grounded_business_reply' },
            },
          }),
        });
      } catch {
        /* Simulate the application's fail-closed provider boundary. */
      }
      return null;
    },
  };
  await vm.runInContext(`(async () => { ${source}\n })()`, context);
  return events;
}

test('malformed model JSON is distinguished from network failure and never counted as a successful rejection', async () => {
  const events = await probe(async () =>
    Response.json({
      choices: [{ finish_reason: 'stop', message: { content: 'not JSON' } }],
    }),
  );
  const errors = events.filter((event) => event.event === 'PROBE_ERROR');
  assert.equal(errors.length, 3);
  assert.ok(
    errors.every(
      (event) =>
        event.phase === 'generated_json' && event.errorName === 'SyntaxError',
    ),
  );
  assert.deepEqual(events.at(-1), { passed: 0, failed: 3, calls: 3 });
});

test('network errors retain only safe type/code diagnostics', async () => {
  const events = await probe(async () => {
    throw new TypeError('private diagnostic text', {
      cause: { code: 'ECONNRESET' },
    });
  });
  const errors = events.filter((event) => event.event === 'PROBE_ERROR');
  assert.equal(errors.length, 3);
  assert.ok(
    errors.every(
      (event) =>
        event.phase === 'fetch' && event.transportCode === 'ECONNRESET',
    ),
  );
  assert.equal(
    JSON.stringify(events).includes('private diagnostic text'),
    false,
  );
});
