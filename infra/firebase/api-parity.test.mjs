import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audit, compare, routeKey } from './api-parity.mjs';

test('all retained controller routes and success statuses match the native API surface', async () => {
  const result = await audit();
  assert.ok(result.sqlOperations > 0);
  assert.ok(result.sharedOperations > 0);
  assert.equal(result.surfaceEquivalent, true);
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.differentStatuses, []);
  assert.deepEqual(result.unreviewed, []);
  assert.deepEqual(result.staleAcknowledgements, []);
  assert.ok(
    !result.missing.some(
      (row) => row.path === '/api/v1/patient-portal/reschedule/options',
    ),
  );
});
test('different parameter names normalize without changing literal route segments', () => {
  assert.equal(
    routeKey('post', '/api/v1/a/:appointmentId'),
    routeKey('POST', '/api/v1/a/{id}'),
  );
  assert.notEqual(routeKey('GET', '/a/options'), routeKey('GET', '/a-options'));
});
test('new missing routes and status differences require explicit review', () => {
  const sql = [
    { method: 'POST', path: '/a/:id', status: '201' },
    { method: 'GET', path: '/missing', status: '200' },
  ];
  const native = {
    paths: { '/a/{otherId}': { post: { responses: { 202: {} } } } },
  };
  const result = compare(sql, native, { missing: {}, statusDifferences: {} });
  assert.deepEqual(result.unreviewed, ['POST /a/{}', 'GET /missing']);
  assert.equal(result.surfaceEquivalent, false);
});
test('a completed route cannot silently retain an obsolete acknowledgement', () => {
  const result = compare(
    [{ method: 'GET', path: '/a', status: '200' }],
    { paths: { '/a': { get: { responses: { 200: {} } } } } },
    { missing: { 'GET /a': 'previously absent' }, statusDifferences: {} },
  );
  assert.equal(result.surfaceEquivalent, true);
  assert.deepEqual(result.staleAcknowledgements, ['GET /a']);
});
test('an accepted asynchronous difference cannot conceal a different new status', () => {
  const result = compare(
    [{ method: 'POST', path: '/a', status: '201' }],
    { paths: { '/a': { post: { responses: { 200: {} } } } } },
    {
      missing: {},
      statusDifferences: {
        'POST /a': { sql: '201', native: ['202'], reason: 'queue' },
      },
    },
  );
  assert.deepEqual(result.unreviewed, ['POST /a']);
});
test('normalized duplicate native routes are rejected', () => {
  assert.throws(
    () =>
      compare(
        [],
        {
          paths: {
            '/a/{first}': { get: { responses: {} } },
            '/a/{second}': { get: { responses: {} } },
          },
        },
        { missing: {}, statusDifferences: {} },
      ),
    /DUPLICATE_NATIVE_ROUTE/,
  );
});
